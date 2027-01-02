import qrcode from "qrcode-generator";
import { useEffect, useMemo, useRef, useState } from "react";
import { Field, PageHeader, Select, TextInput } from "../../components/ui";
import { G, type GlyphName } from "../../components/Glyph";
import { get } from "../../lib/api";
import { useAppSettings } from "../../lib/appSettings";
import { money, type Currency } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { receiptLinkBase, receiptLinkUrl, waDigits } from "../../lib/print";
import { useToast } from "../../lib/toast";
import { useData } from "../../lib/useData";

type Kind = "order" | "whatsapp" | "link" | "phone" | "menu" | "portal" | "signup" | "install" | "location" | "wifi" | "text" | "pay";

const KINDS: { key: Kind; icon: GlyphName; ar: string; en: string }[] = [
  { key: "order", icon: "receipt", ar: "فاتورة طلب", en: "Order invoice" },
  { key: "whatsapp", icon: "chat", ar: "واتساب", en: "WhatsApp" },
  { key: "pay", icon: "card", ar: "شام كاش / دفع", en: "Sham Cash / pay" },
  { key: "menu", icon: "list", ar: "المنيو", en: "Menu" },
  { key: "portal", icon: "cart", ar: "بورتال الزبائن", en: "Client portal" },
  { key: "signup", icon: "sparkle", ar: "طلب حساب جديد", en: "Request an account" },
  { key: "install", icon: "install", ar: "طريقة التثبيت", en: "Install guide" },
  { key: "link", icon: "link", ar: "رابط", en: "Link" },
  { key: "phone", icon: "phone", ar: "رقم تلفون", en: "Phone call" },
  { key: "location", icon: "pin", ar: "موقع", en: "Location" },
  { key: "wifi", icon: "wifi", ar: "واي فاي", en: "Wi-Fi" },
  { key: "text", icon: "pencil", ar: "نص", en: "Text" },
];

interface FoundOrder {
  order: { id: string; number: number; total: number; currency: Currency; status: string; createdAt: string; clientName: string | null };
  link: string;
}

interface PayMethod {
  id: string;
  nameAr: string;
  nameEn: string;
  kind: string;
  active: boolean;
  qrImage?: string;
}

/** Wi-Fi QR text: special characters must be escaped or phones read the wrong password. */
const wifiEsc = (v: string) => v.replace(/([\\;,:"])/g, "\\$1");

/** Draws the QR (plus an optional caption and the shop logo in the middle) on a canvas, ready to save as PNG. */
function drawQr(canvas: HTMLCanvasElement, text: string, opts: { caption: string; sub: string; logo: HTMLImageElement | null; color: string; size: number }) {
  const q = qrcode(0, opts.logo ? "H" : "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  const quiet = 4;
  const cell = Math.max(2, Math.floor(opts.size / (n + quiet * 2)));
  const qrPx = cell * (n + quiet * 2);
  const capH = (opts.caption ? Math.round(qrPx * 0.11) : 0) + (opts.sub ? Math.round(qrPx * 0.07) : 0);
  canvas.width = qrPx;
  canvas.height = qrPx + capH;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = opts.color;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) ctx.fillRect((c + quiet) * cell, (r + quiet) * cell, cell, cell);
  if (opts.logo) {
    // the logo covers ~20% of the code; error correction H keeps it readable
    const box = Math.round(n * cell * 0.22);
    const x = (qrPx - box) / 2;
    ctx.fillStyle = "#fff";
    ctx.fillRect(x - cell, x - cell, box + cell * 2, box + cell * 2);
    const ratio = opts.logo.naturalWidth / opts.logo.naturalHeight || 1;
    const w = ratio >= 1 ? box : box * ratio;
    const h = ratio >= 1 ? box / ratio : box;
    ctx.drawImage(opts.logo, (qrPx - w) / 2, (qrPx - h) / 2, w, h);
  }
  ctx.textAlign = "center";
  ctx.direction = /[؀-ۿ]/.test(opts.caption + opts.sub) ? "rtl" : "ltr";
  let y = qrPx - cell * 1.5;
  if (opts.caption) {
    const fs = Math.round(qrPx * 0.075);
    ctx.fillStyle = "#000";
    ctx.font = `bold ${fs}px Tahoma, "Segoe UI", Arial, sans-serif`;
    y += fs;
    ctx.fillText(opts.caption, qrPx / 2, y, qrPx - cell * 4);
  }
  if (opts.sub) {
    const fs = Math.round(qrPx * 0.048);
    ctx.fillStyle = "#333";
    ctx.font = `${fs}px Tahoma, "Segoe UI", Arial, sans-serif`;
    y += fs * 1.4;
    ctx.fillText(opts.sub, qrPx / 2, y, qrPx - cell * 4);
  }
}

/** Make a QR code for anything the shop shares — an order's invoice, WhatsApp, the menu, Wi-Fi… — and save it as a PNG. */
export function QrRoomPage() {
  const { tr, pick, lang, err } = useI18n();
  const toast = useToast();
  const { s } = useAppSettings();
  const methods = useData<{ rows: PayMethod[] }>("/money/methods");
  const [kind, setKind] = useState<Kind>("order");
  const [f, setF] = useState({ number: "", phone: s?.printing.receiptWhatsapp || s?.business.phone || "", message: "", url: "https://", text: "", ssid: "", wifiPass: "", wifiType: "WPA", place: "", methodId: "" });
  const [found, setFound] = useState<FoundOrder | null>(null);
  const [caption, setCaption] = useState("");
  const [sub, setSub] = useState("");
  const [withLogo, setWithLogo] = useState(true);
  const [color, setColor] = useState("#000000");
  const [size, setSize] = useState(1024);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const base = receiptLinkBase(s?.printing) || window.location.origin;

  useEffect(() => {
    const img = new Image();
    img.onload = () => setLogo(img);
    img.src = s?.business.logo || "/logo.png";
  }, [s?.business.logo]);

  const payMethods = (methods.data?.rows ?? []).filter((m) => m.active && m.kind === "box");
  const payMethod = payMethods.find((m) => m.id === f.methodId) ?? payMethods.find((m) => m.qrImage) ?? null;

  const text = useMemo(() => {
    switch (kind) {
      case "order":
        return found ? receiptLinkUrl({ receiptLinkQr: true, receiptLinkBase: s?.printing.receiptLinkBase }, found.link) || `${window.location.origin}/r/${found.link}` : "";
      case "whatsapp": {
        const d = waDigits(f.phone);
        return d ? `https://wa.me/${d}${f.message.trim() ? `?text=${encodeURIComponent(f.message.trim())}` : ""}` : "";
      }
      case "link":
        return /^https?:\/\/\S+\.\S+/.test(f.url.trim()) ? f.url.trim() : "";
      case "phone":
        return f.phone.replace(/[^\d+]/g, "").length >= 6 ? `tel:${f.phone.replace(/[^\d+]/g, "")}` : "";
      case "menu":
        return `${base}/menu`;
      case "portal":
        return `${base}/portal`;
      case "signup":
        return `${base}/portal/signup`;
      case "install":
        return `${base}/portal/install`;
      case "location": {
        const v = f.place.trim();
        if (!v) return "";
        if (/^https?:\/\//.test(v)) return v;
        return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v)}`;
      }
      case "wifi":
        return f.ssid.trim() ? `WIFI:T:${f.wifiType};S:${wifiEsc(f.ssid.trim())};${f.wifiType === "nopass" ? "" : `P:${wifiEsc(f.wifiPass)};`};` : "";
      case "text":
        return f.text.trim();
      case "pay":
        return "";
    }
  }, [kind, f, found, base, s?.printing.receiptLinkBase]);

  // A sensible caption for each kind, until the admin types their own.
  const autoCaption = useMemo(() => {
    switch (kind) {
      case "order":
        return found ? tr(`فاتورة #${found.order.number}`, `Invoice #${found.order.number}`) : "";
      case "whatsapp":
        return tr("راسلنا على واتساب", "Chat with us on WhatsApp");
      case "menu":
        return tr("المنيو", "Our menu");
      case "portal":
        return tr("اطلب من تلفونك", "Order from your phone");
      case "signup":
        return tr("افتح حساب واطلب من تلفونك", "Get an account, order from your phone");
      case "install":
        return tr("ثبّت تطبيقنا", "Install our app");
      case "wifi":
        return f.ssid ? `Wi-Fi: ${f.ssid}` : "";
      case "phone":
        return tr("اتصل فينا", "Call us");
      case "location":
        return tr("موقعنا", "Find us");
      default:
        return "";
    }
  }, [kind, found, f.ssid, tr]);
  const cap = caption || autoCaption;
  const subLine = sub || (s ? pick(s.business) : "");

  useEffect(() => {
    if (canvas.current && text) drawQr(canvas.current, text, { caption: cap, sub: subLine, logo: withLogo ? logo : null, color, size });
  }, [text, cap, subLine, withLogo, logo, color, size]);

  const findOrder = async () => {
    try {
      setFound(await get<FoundOrder>(`/orders/find?number=${encodeURIComponent(f.number.trim())}`));
    } catch (e) {
      setFound(null);
      toast(err(e), "error");
    }
  };

  const fileName = `qr-${kind}${kind === "order" && found ? `-${found.order.number}` : ""}.png`;
  const download = () => {
    if (!canvas.current) return;
    const a = document.createElement("a");
    a.href = canvas.current.toDataURL("image/png");
    a.download = fileName;
    a.click();
  };
  const share = async () => {
    if (!canvas.current) return;
    const blob = await new Promise<Blob | null>((r) => canvas.current!.toBlob(r, "image/png"));
    if (!blob) return;
    const file = new File([blob], fileName, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: cap || "QR", text: kind === "order" ? text : undefined });
      } catch {
        /* closed */
      }
    } else download();
  };
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    toast(tr("انتسخ الرابط", "Link copied"));
  };
  const printIt = () => {
    if (!canvas.current) return;
    const w = window.open("", "_blank", "width=480,height=640");
    if (!w) return;
    w.document.write(`<html><body style="margin:0;display:flex;justify-content:center"><img src="${canvas.current.toDataURL("image/png")}" style="width:70mm" onload="print();setTimeout(()=>close(),300)"></body></html>`);
    w.document.close();
  };

  const field = (key: keyof typeof f, label: string, props: Record<string, unknown> = {}) => (
    <Field label={label} htmlFor={`qr-${key}`}>
      <TextInput id={`qr-${key}`} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} {...props} />
    </Field>
  );

  return (
    <>
      <PageHeader title={tr("غرفة الـ QR", "QR room")} subtitle={tr("اعمل كود QR لأي شي: فاتورة طلب، واتساب، المنيو، الواي فاي… ونزّلو صورة PNG أو ابعتو للزبون.", "Make a QR code for anything: an order's invoice, WhatsApp, the menu, Wi-Fi… then save it as a PNG or send it to the client.")} />
      <div data-tour="qr-kinds" className="mb-5 flex flex-wrap gap-2" role="tablist">
        {KINDS.map((k) => (
          <button
            key={k.key}
            role="tab"
            aria-selected={kind === k.key}
            onClick={() => {
              setKind(k.key);
              setCaption("");
            }}
            className={`rounded-xl border-2 px-3 py-2 text-sm font-semibold ${kind === k.key ? "border-ink bg-ink text-white" : "border-line hover:border-muted"}`}
          >
            <G n={k.icon} /> {tr(k.ar, k.en)}
          </button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_minmax(280px,420px)]">
        <div className="card grid content-start gap-3">
          {kind === "order" && (
            <>
              <div className="flex items-end gap-2">
                <div className="flex-1">{field("number", tr("رقم الطلب", "Order number"), { inputMode: "numeric", dir: "ltr", className: "num", onKeyDown: (e: KeyboardEvent) => e.key === "Enter" && void findOrder() })}</div>
                <button className="btn btn-primary" disabled={!f.number.trim()} onClick={() => void findOrder()}>
                  {tr("جيب الطلب", "Find")}
                </button>
              </div>
              {found && (
                <p className="rounded-xl bg-good/10 p-3 text-sm">
                  <b>#{found.order.number}</b> · {found.order.clientName ?? tr("زبون عابر", "Walk-in")} · <span className="num ltr">{money(found.order.total, found.order.currency, lang)}</span>
                  <br />
                  {tr("الكود بيفتح الفاتورة الكاملة عتلفون الزبون.", "The code opens the full invoice on the client's phone.")}
                </p>
              )}
            </>
          )}
          {kind === "whatsapp" && (
            <>
              {field("phone", tr("رقم الواتساب", "WhatsApp number"), { dir: "ltr", inputMode: "tel", placeholder: "+963 9xx xxx xxx" })}
              <Field label={tr("رسالة جاهزة (اختياري)", "Ready message (optional)")} htmlFor="qr-msg">
                <textarea id="qr-msg" className="input min-h-[80px]" value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} placeholder={tr("مرحبا، بدي اطلب…", "Hi, I'd like to order…")} />
              </Field>
            </>
          )}
          {kind === "phone" && field("phone", tr("الرقم", "Number"), { dir: "ltr", inputMode: "tel" })}
          {kind === "link" && field("url", tr("الرابط", "Link"), { dir: "ltr", inputMode: "url" })}
          {(kind === "menu" || kind === "portal" || kind === "signup" || kind === "install") && <p className="text-sm text-muted ltr break-all">{text}</p>}
          {kind === "location" && field("place", tr("رابط خرائط غوغل أو العنوان أو الإحداثيات", "Google Maps link, address or coordinates"), { dir: "auto", placeholder: "33.5138, 36.2765" })}
          {kind === "wifi" && (
            <>
              {field("ssid", tr("اسم الشبكة", "Network name"), { dir: "ltr" })}
              <div className="grid grid-cols-2 gap-3">
                {field("wifiPass", tr("كلمة السر", "Password"), { dir: "ltr" })}
                <Field label={tr("الحماية", "Security")} htmlFor="qr-wt">
                  <Select id="qr-wt" value={f.wifiType} onChange={(e) => setF({ ...f, wifiType: e.target.value })}>
                    <option value="WPA">WPA / WPA2</option>
                    <option value="WEP">WEP</option>
                    <option value="nopass">{tr("بلا كلمة سر", "Open")}</option>
                  </Select>
                </Field>
              </div>
            </>
          )}
          {kind === "text" && (
            <Field label={tr("النص", "Text")} htmlFor="qr-text">
              <textarea id="qr-text" className="input min-h-[100px]" value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} />
            </Field>
          )}
          {kind === "pay" && (
            <>
              {payMethods.length > 1 && (
                <Field label={tr("طريقة الدفع", "Payment method")} htmlFor="qr-pm">
                  <Select id="qr-pm" value={payMethod?.id ?? ""} onChange={(e) => setF({ ...f, methodId: e.target.value })}>
                    {payMethods.map((m) => (
                      <option key={m.id} value={m.id}>
                        {pick(m)}
                        {m.qrImage ? " · QR" : ""}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              {payMethod?.qrImage ? (
                <div className="grid justify-items-center gap-3">
                  <img src={payMethod.qrImage} alt={pick(payMethod)} className="max-h-80 rounded-xl border border-line" />
                  <a className="btn btn-primary" href={payMethod.qrImage} download={`qr-${pick(payMethod)}.png`}>
                    <G n="download" /> {tr("نزّل الصورة", "Download picture")}
                  </a>
                </div>
              ) : (
                <p className="rounded-xl bg-warn/10 p-3 text-sm">
                  {tr("ما في صورة QR لهالطريقة. حطها من الإعدادات ← الصناديق والدفع ← طرق الدفع ← تعديل.", "No QR picture for this method yet. Add it in Settings → Money → Payment methods → Edit.")}
                </p>
              )}
            </>
          )}

          {kind !== "pay" && (
            <details className="mt-2 rounded-xl border border-line p-3">
              <summary className="cursor-pointer font-semibold">{tr("الشكل", "Look")}</summary>
              <div className="mt-3 grid gap-3">
                <Field label={tr("الكلام تحت الكود", "Caption under the code")} htmlFor="qr-cap" hint={autoCaption ? tr(`فاضي = «${autoCaption}»`, `Empty = “${autoCaption}”`) : undefined}>
                  <TextInput id="qr-cap" dir="auto" value={caption} onChange={(e) => setCaption(e.target.value)} />
                </Field>
                <Field label={tr("سطر تاني", "Second line")} htmlFor="qr-sub" hint={tr("فاضي = اسم المحل", "Empty = shop name")}>
                  <TextInput id="qr-sub" dir="auto" value={sub} onChange={(e) => setSub(e.target.value)} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label={tr("اللون", "Colour")} htmlFor="qr-col">
                    <input id="qr-col" type="color" className="h-10 w-full rounded-xl border border-line" value={color} onChange={(e) => setColor(e.target.value)} />
                  </Field>
                  <Field label={tr("الحجم", "Size")} htmlFor="qr-size">
                    <Select id="qr-size" value={String(size)} onChange={(e) => setSize(Number(e.target.value))}>
                      <option value="512">{tr("صغير", "Small")} · 512 px</option>
                      <option value="1024">{tr("وسط", "Medium")} · 1024 px</option>
                      <option value="2048">{tr("كبير (للطباعة)", "Large (print)")} · 2048 px</option>
                    </Select>
                  </Field>
                </div>
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" className="h-4 w-4 accent-ink" checked={withLogo} onChange={(e) => setWithLogo(e.target.checked)} />
                  {tr("حط اللوغو بالنص", "Logo in the middle")}
                </label>
              </div>
            </details>
          )}
        </div>

        {kind !== "pay" && (
          <div className="card grid content-start justify-items-center gap-3">
            {text ? (
              <>
                <canvas ref={canvas} className="h-auto w-full max-w-[360px] rounded-xl border border-line" aria-label={cap || "QR"} />
                <div className="flex flex-wrap justify-center gap-2">
                  <button className="btn btn-primary" onClick={download}>
                    <G n="download" /> PNG
                  </button>
                  <button className="btn" onClick={() => void share()}>
                    <G n="share" /> {tr("ابعت", "Share")}
                  </button>
                  <button className="btn" onClick={printIt}>
                    <G n="printer" /> {tr("اطبع", "Print")}
                  </button>
                  {/^https?:/.test(text) && (
                    <button className="btn" onClick={() => void copy()}>
                      <G n="link" /> {tr("انسخ الرابط", "Copy link")}
                    </button>
                  )}
                </div>
                {/^https?:/.test(text) && (
                  <a className="max-w-full break-all text-xs text-muted ltr hover:underline" href={text} target="_blank" rel="noreferrer">
                    {text}
                  </a>
                )}
              </>
            ) : (
              <p className="py-16 text-center text-faint">{tr("عبّي المعلومات وبيطلع الكود هون", "Fill in the details and the code shows here")}</p>
            )}
          </div>
        )}
      </div>
    </>
  );
}
