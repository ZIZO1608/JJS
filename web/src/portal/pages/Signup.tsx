import { useState, type FormEvent } from "react";
import { Field, TextInput } from "../../components/ui";
import { ApiError, post } from "../../lib/api";
import { G, type GlyphName } from "../../components/Glyph";
import { Illus } from "../../components/Illus";
import { useI18n } from "../../lib/i18n";
import { usePortalAuth } from "../auth";

/** Used when the shop hasn't set its own WhatsApp number yet (same as the support link). */
const FALLBACK_WHATSAPP = "963942556404";
/** Remembers on this phone that a request was sent, so the login screen can say "we got it". */
export const SENT_KEY = "jjs.portal.signup-sent";

type Kind = "business" | "individual";
interface Sent {
  name: string;
  at: string;
  text: string;
}

export function readSent(): Sent | null {
  try {
    const s = JSON.parse(localStorage.getItem(SENT_KEY) ?? "null") as Sent | null;
    // after two weeks the note is stale: they either have a login by now or should ask again
    return s && Date.now() - Date.parse(s.at) < 14 * 864e5 ? s : null;
  } catch {
    return null;
  }
}

export const waUrl = (number: string, text: string) => `https://wa.me/${number || FALLBACK_WHATSAPP}?text=${encodeURIComponent(text)}`;

function WaIcon({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.39-1.47-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.18.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.07c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.7.63.71.22 1.36.19 1.87.12.57-.09 1.76-.72 2-1.41.25-.7.25-1.29.18-1.41-.08-.13-.27-.2-.57-.35M12.05 21.8h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.89-9.88 2.64 0 5.12 1.03 6.99 2.9a9.82 9.82 0 0 1 2.89 6.99c0 5.45-4.44 9.88-9.88 9.88m8.41-18.3A11.82 11.82 0 0 0 12.05 0C5.5 0 .16 5.34.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.89 0-3.18-1.24-6.17-3.48-8.41z" />
    </svg>
  );
}

/** Big green "open WhatsApp" button with the message already written. */
export function WhatsAppButton({ number, text, label }: { number: string; text: string; label: string }) {
  return (
    <a href={waUrl(number, text)} target="_blank" rel="noreferrer" className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#25D366] px-4 py-3.5 text-base font-bold text-white shadow-md transition active:scale-[0.98]">
      <WaIcon />
      {label}
    </a>
  );
}

function Steps({ at }: { at: 1 | 2 | 3 }) {
  const { tr } = useI18n();
  const steps = [tr("ابعت الطلب", "Send the request"), tr("احكينا عواتساب", "Message us"), tr("استلم حسابك", "Get your login")];
  return (
    <ol className="mb-5 grid grid-cols-3 gap-2 text-center text-xs">
      {steps.map((s, i) => {
        const n = i + 1;
        const done = n < at;
        const now = n === at;
        return (
          <li key={s} className="grid justify-items-center gap-1">
            <span className={`grid h-8 w-8 place-items-center rounded-full text-sm font-bold ${done ? "bg-good text-white" : now ? "bg-brand text-white" : "bg-sunken text-faint"}`}>{done ? <G n="check" /> : n}</span>
            <span className={now ? "font-semibold text-ink" : "text-muted"}>{s}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** The "request an account" card on the portal login screen. */
export function SignupCard({ onBack }: { onBack: () => void }) {
  const { tr, lang, err } = useI18n();
  const { business } = usePortalAuth();
  const [f, setF] = useState({ type: "business" as Kind, name: "", businessName: "", phone: "", area: "", note: "", website: "" });
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ whatsapp: string; text: string } | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const shop = business ? (lang === "ar" ? business.nameAr : business.nameEn) : "JJ's";

  const locate = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setPin({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) });
        setLocating(false);
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const message = () => {
    const lines = [
      tr(`مرحبا ${shop} 👋`, `Hi ${shop} 👋`),
      tr("بدي حساب على تطبيق الطلبات.", "I'd like an account on the ordering app."),
      "",
      `${tr("الاسم", "Name")}: ${f.name.trim()}`,
      f.type === "business" && f.businessName.trim() ? `${tr("المحل", "Shop")}: ${f.businessName.trim()}` : "",
      `${tr("الرقم", "Phone")}: ${f.phone.trim()}`,
      f.area.trim() ? `${tr("المنطقة", "Area")}: ${f.area.trim()}` : "",
      pin ? `${tr("الموقع", "Location")}: https://maps.google.com/?q=${pin.lat},${pin.lng}` : "",
      f.note.trim() ? `${tr("ملاحظة", "Note")}: ${f.note.trim()}` : "",
    ];
    return lines.filter((l, i) => l || i === 2).join("\n");
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const bad: Record<string, string> = {};
    if (f.name.trim().length < 2) bad.name = tr("اكتب اسمك", "Write your name");
    if (f.type === "business" && !f.businessName.trim()) bad.businessName = tr("اكتب اسم المحل", "Write the shop name");
    const digits = f.phone.replace(/\D/g, "");
    if (digits.length < 8 || digits.length > 15) bad.phone = tr("اكتب رقم صحيح (يفضّل رقم الواتساب)", "Write a real number (your WhatsApp one)");
    setErrors(bad);
    if (Object.keys(bad).length) return;
    setBusy(true);
    try {
      const r = await post<{ whatsapp: string }>("/portal/signup", { ...f, lat: pin?.lat ?? null, lng: pin?.lng ?? null, language: lang });
      const text = message();
      localStorage.setItem(SENT_KEY, JSON.stringify({ name: f.name.trim(), at: new Date().toISOString(), text } satisfies Sent));
      setSent({ whatsapp: r.whatsapp, text });
    } catch (x) {
      setErrors({ form: x instanceof ApiError && x.code === "too_many" ? tr("بعتت كتير طلبات. احكينا عواتساب مباشرة.", "Too many requests. Message us on WhatsApp directly.") : err(x) });
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <div className="relative z-10 mx-auto -mt-10 w-[calc(100%-2rem)] max-w-sm rounded-3xl bg-surface p-6 text-center shadow-xl">
        <Steps at={2} />
        <div className="animate-[portal-pop_.5s_ease-out]">
          <Illus name="welcome" className="h-24 w-28" />
        </div>
        <h2 className="mt-3 text-xl font-bold">{tr("وصلنا طلبك!", "We got your request!")}</h2>
        <p className="mt-2 text-muted">{tr("آخر خطوة: ابعتلنا رسالة عواتساب لنتعرّف عليك ونجهّزلك الحساب بسرعة. الرسالة مكتوبة جاهزة، بس اضغط إرسال.", "One last step: send us a WhatsApp message so we can get your account ready fast. It's already written, just press send.")}</p>
        <div className="mt-5">
          <WhatsAppButton number={sent.whatsapp} text={sent.text} label={tr("ابعت عواتساب", "Send on WhatsApp")} />
        </div>
        <p className="mt-4 rounded-2xl bg-sunken px-4 py-3 text-sm text-muted"><G n="lock" className="text-brand" /> {tr("رح يوصلك اسم المستخدم وكلمة المرور عواتساب، وبعدها بتفوت من هون.", "You'll get your username and password on WhatsApp, then you sign in here.")}</p>
        <button type="button" className="btn btn-ghost mx-auto mt-3" onClick={onBack}>
          {tr("رجوع لتسجيل الدخول", "Back to sign in")}
        </button>
      </div>
    );
  }

  const typeBtn = (k: Kind, icon: GlyphName, label: string) => (
    <button
      type="button"
      onClick={() => set("type", k)}
      aria-pressed={f.type === k}
      className={`flex items-center justify-center gap-2 rounded-2xl border-2 px-3 py-3 font-semibold transition ${f.type === k ? "border-brand bg-brand/10 text-ink" : "border-line text-muted"}`}
    >
      <span className={`text-xl ${f.type === k ? "text-brand" : ""}`} aria-hidden>
        <G n={icon} />
      </span>
      {label}
    </button>
  );

  return (
    <form onSubmit={submit} noValidate className="relative z-10 mx-auto -mt-10 w-[calc(100%-2rem)] max-w-sm rounded-3xl bg-surface p-6 shadow-xl">
      <Steps at={1} />
      <h2 className="text-lg font-bold"><G n="sparkle" className="text-brand" /> {tr("اطلب حساب جديد", "Request an account")}</h2>
      <p className="mb-4 mt-1 text-sm text-muted">{tr("عبّي هالمعلومات، وبعدين احكينا عواتساب ومنعملك اسم مستخدم وكلمة مرور.", "Fill this in, then message us on WhatsApp and we'll make your username and password.")}</p>
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-2" role="group" aria-label={tr("نوع الحساب", "Account type")}>
          {typeBtn("business", "store", tr("محل / شركة", "Shop / company"))}
          {typeBtn("individual", "user", tr("شخص", "Person"))}
        </div>
        <Field label={tr("اسمك", "Your name")} htmlFor="su-name" error={errors.name}>
          <TextInput id="su-name" autoComplete="name" className="!text-base" value={f.name} onChange={(e) => set("name", e.target.value)} />
        </Field>
        {f.type === "business" && (
          <Field label={tr("اسم المحل", "Shop name")} htmlFor="su-shop" error={errors.businessName}>
            <TextInput id="su-shop" autoComplete="organization" className="!text-base" value={f.businessName} onChange={(e) => set("businessName", e.target.value)} />
          </Field>
        )}
        <Field label={tr("رقم الواتساب", "WhatsApp number")} htmlFor="su-phone" error={errors.phone}>
          <TextInput id="su-phone" type="tel" inputMode="tel" autoComplete="tel" dir="ltr" placeholder="09xx xxx xxx" className="!text-base" value={f.phone} onChange={(e) => set("phone", e.target.value)} />
        </Field>
        <Field label={tr("المنطقة / العنوان (اختياري)", "Area / address (optional)")} htmlFor="su-area">
          <TextInput id="su-area" autoComplete="street-address" className="!text-base" value={f.area} onChange={(e) => set("area", e.target.value)} />
        </Field>
        <button type="button" onClick={pin ? () => setPin(null) : locate} disabled={locating} className={`flex items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-3 py-2.5 text-sm font-semibold ${pin ? "border-good text-good" : "border-line text-muted"}`}>
          {locating ? tr("عم نجيب موقعك…", "Getting your location…") : pin ? <><G n="check" /> {tr("تم إرفاق موقعك (اضغط للإزالة)", "Location added (tap to remove)")}</> : <><G n="pin" /> {tr("شارك موقعي (اختياري)", "Share my location (optional)")}</>}
        </button>
        <Field label={tr("ملاحظة (اختياري)", "Note (optional)")} htmlFor="su-note">
          <TextInput id="su-note" className="!text-base" value={f.note} onChange={(e) => set("note", e.target.value)} placeholder={tr("مثلاً: بدنا 20 ساندويشة كل يوم", "e.g. we'd want 20 sandwiches a day")} />
        </Field>
        {/* hidden from people; bots that fill every box give themselves away */}
        <input type="text" name="website" tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => set("website", e.target.value)} className="absolute -left-[9999px] h-0 w-0 opacity-0" aria-hidden />
        {errors.form && <p className="rounded-xl bg-bad/10 px-3 py-2 text-sm text-bad">{errors.form}</p>}
        <button className="btn btn-primary mt-1 w-full !py-3 text-base" disabled={busy}>
          {busy ? "…" : tr("ابعت الطلب", "Send request")}
        </button>
        <button type="button" className="btn btn-ghost w-full" onClick={onBack}>
          {tr("عندي حساب، رجوع لتسجيل الدخول", "I have an account, back to sign in")}
        </button>
      </div>
    </form>
  );
}
