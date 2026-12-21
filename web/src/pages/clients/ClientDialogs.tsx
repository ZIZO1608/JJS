import { useEffect, useRef, useState } from "react";
import { parseLatLng, type LatLng } from "@shared/maps";
import { LazyMap } from "../../components/LazyMap";
import { LookupSelect } from "../../components/LookupSelect";
import { Field, Modal, Select, TextInput } from "../../components/ui";
import { ApiError, post, put } from "../../lib/api";
import { useAppSettings } from "../../lib/appSettings";
import { displayRate, money, num, showsUsd, startCurrency, type Currency } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { useToast } from "../../lib/toast";
import type { ClientSummary, Named, PaymentMethod } from "../../lib/types";
import { useData } from "../../lib/useData";
import { discountLabel } from "../../components/DiscountInput";
import type { PortalCredentials } from "./PortalAccess";
import { usdEntry } from "../kit";
import { G } from "../../components/Glyph";

export interface Tier extends Named {
  discountPct: number;
  discountAmount: number;
  discountCurrency: Currency;
  sort: number;
}

/** Create or edit a client (shop, café, study zone, freelancer…). */
export interface PriceListRow extends Named {
  active: boolean;
}

export function ClientDialog({ client, onClose, onSaved }: { client: ClientSummary | null; onClose: () => void; onSaved: (id: string, portal?: PortalCredentials | null) => void }) {
  const { tr, pick, err, fieldErrors, lang } = useI18n();
  const toast = useToast();
  const { s: app } = useAppSettings();
  const tiers = useData<{ rows: Tier[] }>("/clients/tiers");
  const lists = useData<{ rows: PriceListRow[] }>("/clients/price-lists");
  const reps = useData<{ rows: { id: string; name: string }[] }>("/money/reps");
  const limitEntry = usdEntry(lang);
  const [f, setF] = useState({
    type: client?.type ?? ("business" as ClientSummary["type"]),
    name: client?.name ?? "",
    contactPerson: client?.contactPerson ?? "",
    phone: client?.phone ?? "",
    address: client?.address ?? "",
    tierId: client?.tierId ?? "",
    tagId: client?.tagId ?? "",
    receiptLanguage: client?.receiptLanguage ?? ("ar" as "ar" | "en"),
    creditLimitUsd: limitEntry.shown(client?.creditLimitUsd ?? 0),
    creditBlock: client?.creditBlock ?? false,
    note: client?.note ?? "",
    active: client?.active ?? true,
    areaId: client?.areaId ?? "",
    paymentTermsDays: String(client?.paymentTermsDays ?? (app?.orders as { defaultPaymentTermsDays?: number } | undefined)?.defaultPaymentTermsDays ?? 7),
    priceListId: client?.priceListId ?? "",
    consignment: client?.consignment ?? false,
    repId: client?.repId ?? "",
    lat: client?.lat ?? (null as number | null),
    lng: client?.lng ?? (null as number | null),
    mapUrl: client?.mapUrl ?? "",
    dropPoint: client?.dropPoint ?? false,
    dropCutType: client?.dropCutType ?? ("pct" as ClientSummary["dropCutType"]),
    dropCutValue: String(client?.dropCutValue ?? 0),
    dropCutCurrency: client?.dropCutCurrency ?? startCurrency(app?.defaultCurrency),
    dropMoney: client?.dropMoney ?? ("cash" as ClientSummary["dropMoney"]),
  });
  const [portalAccess, setPortalAccess] = useState(true);
  const [login, setLogin] = useState({ username: "", password: "" });
  const loginOk = !portalAccess || (/^[a-zA-Z0-9._-]{3,40}$/.test(login.username.trim()) && login.password.length >= 6);
  const [opening, setOpening] = useState({ amount: "", currency: startCurrency(app?.defaultCurrency) });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      const limit = limitEntry.toUsd(f.creditLimitUsd, client?.creditLimitUsd);
      const terms = num(f.paymentTermsDays);
      const body: Record<string, unknown> = {
        ...f,
        tierId: f.tierId || null,
        tagId: f.tagId || null,
        areaId: f.areaId || null,
        priceListId: f.priceListId || null,
        repId: f.repId || null,
        paymentTermsDays: Number.isNaN(terms) ? 0 : Math.round(terms),
        creditLimitUsd: Number.isNaN(limit) ? 0 : limit,
        dropCutValue: Number.isNaN(num(f.dropCutValue)) ? 0 : num(f.dropCutValue),
      };
      if (!client) {
        body.portalAccess = portalAccess;
        if (portalAccess) {
          body.portalUsername = login.username.trim();
          body.portalPassword = login.password;
        }
        const ob = num(opening.amount);
        if (!Number.isNaN(ob) && ob !== 0) {
          body.openingBalance = ob;
          body.openingCurrency = opening.currency;
        }
      }
      const r = client ? await put<{ row: ClientSummary; portal?: undefined }>(`/clients/${client.id}`, body) : await post<{ row: ClientSummary; portal: PortalCredentials | null }>("/clients", body);
      toast(tr("تم الحفظ", "Saved"));
      onSaved(r.row.id, r.portal);
    } catch (e) {
      if (e instanceof ApiError && e.issues) setErrors(fieldErrors(e));
      else toast(err(e), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      wide
      title={client ? tr("تعديل الزبون", "Edit client") : tr("زبون جديد", "New client")}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {tr("إلغاء", "Cancel")}
          </button>
          <button className="btn btn-primary" onClick={save} disabled={saving || !f.name.trim() || (!client && !loginOk)}>
            {saving ? tr("جارٍ الحفظ…", "Saving…") : tr("حفظ", "Save")}
          </button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("الاسم", "Name")} htmlFor="c-name" error={errors.name}>
          <TextInput id="c-name" value={f.name} onChange={(e) => set("name", e.target.value)} placeholder={tr("مثلاً: ستادي زون فوكس", "e.g. Focus Study Zone")} />
        </Field>
        <Field label={tr("النوع", "Type")} htmlFor="c-tag" hint={tr("مقهى، ستادي زون، محل…", "Café, study zone, shop…")}>
          <LookupSelect id="c-tag" listType="client_tag" value={f.tagId} onChange={(v) => set("tagId", v)} />
        </Field>
        <Field label={tr("رقم الهاتف", "Phone number")} htmlFor="c-phone" error={errors.phone}>
          <TextInput id="c-phone" dir="ltr" inputMode="tel" value={f.phone} onChange={(e) => set("phone", e.target.value)} placeholder="09…" />
        </Field>
        <Field label={tr("المدير / المسؤول عن المكان", "Manager of the place")} htmlFor="c-contact" error={errors.contactPerson}>
          <TextInput id="c-contact" value={f.contactPerson} onChange={(e) => set("contactPerson", e.target.value)} />
        </Field>
        <div className="sm:col-span-2">
          <LocationField
            address={f.address}
            mapUrl={f.mapUrl}
            at={f.lat != null && f.lng != null ? { lat: f.lat, lng: f.lng } : null}
            error={errors.address}
            onChange={(v) => setF((x) => ({ ...x, ...v }))}
          />
        </div>
        <div className="sm:col-span-2">
          <DropPointFields f={f} set={set} error={errors.dropCutValue} />
        </div>
        <div className="sm:col-span-2">
          <Field label={tr("ملاحظات", "Notes")} htmlFor="c-note" error={errors.note}>
            <textarea id="c-note" rows={2} className="input" value={f.note} onChange={(e) => set("note", e.target.value)} />
          </Field>
        </div>
        {!client && (
          <label className="flex items-start gap-2 rounded-xl border border-line bg-sunken/50 p-3 sm:col-span-2">
            <input type="checkbox" className="mt-1 h-4 w-4 accent-ink" checked={portalAccess} onChange={(e) => setPortalAccess(e.target.checked)} />
            <span>
              <span className="block font-semibold">{tr("أنشئ دخولاً للزبون (طلب من الهاتف)", "Give the client a login (order from their phone)")}</span>
              <span className="block text-sm text-muted">{tr("إنت بتكتب اسم المستخدم وكلمة المرور، والزبون ما بيقدر يغيّرها.", "You type the username and password; the client can't change them.")}</span>
            </span>
          </label>
        )}
        {!client && portalAccess && (
          <div className="grid gap-3 rounded-xl border border-line p-3 sm:col-span-2 sm:grid-cols-2">
            <Field label={tr("اسم المستخدم", "Username")} htmlFor="c-pu" hint={tr("أحرف إنكليزية وأرقام", "English letters and numbers")}>
              <TextInput id="c-pu" dir="ltr" autoCapitalize="none" autoComplete="off" value={login.username} onChange={(e) => setLogin({ ...login, username: e.target.value })} />
            </Field>
            <Field label={tr("كلمة المرور", "Password")} htmlFor="c-pp" hint={tr("6 أحرف على الأقل", "At least 6 characters")}>
              <TextInput id="c-pp" dir="ltr" autoComplete="off" value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} />
            </Field>
          </div>
        )}
      </div>

      <details className="mt-4 rounded-xl border border-line">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 font-semibold">
          {tr("خيارات إضافية", "More options")}
          <span className="text-xs font-normal text-muted">{tr("الخصم، الأسعار، المندوب، الدين…", "Discount, prices, rep, credit…")}</span>
        </summary>
        <div className="grid gap-3 border-t border-line p-4 sm:grid-cols-2">
          <Field label={tr("الفئة (خصم)", "Tier (discount)")} htmlFor="c-tier" hint={tr("مثلاً: زبون مميّز يأخذ خصم ١٠٪", "e.g. Favourite gets 10% off")}>
            <Select id="c-tier" value={f.tierId} onChange={(e) => set("tierId", e.target.value)}>
              <option value="">—</option>
              {tiers.data?.rows.map((t) => (
                <option key={t.id} value={t.id}>
                  {pick(t)} ({discountLabel(t.discountPct, t.discountAmount, t.discountCurrency, lang) || "0%"})
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("المنطقة", "Area")} htmlFor="c-area">
            <LookupSelect id="c-area" listType="area" value={f.areaId} onChange={(v) => set("areaId", v)} />
          </Field>
          <Field label={tr("قائمة الأسعار", "Price list")} htmlFor="c-pl" hint={tr("فاضي = سعر المنيو", "Empty = menu price")}>
            <Select id="c-pl" value={f.priceListId} onChange={(e) => set("priceListId", e.target.value)}>
              <option value="">—</option>
              {lists.data?.rows
                .filter((l) => l.active || l.id === f.priceListId)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {pick(l)}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label={tr("المندوب", "Delivery rep")} htmlFor="c-rep">
            <Select id="c-rep" value={f.repId} onChange={(e) => set("repId", e.target.value)}>
              <option value="">—</option>
              {reps.data?.rows.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("مدة السداد (أيام)", "Days to pay")} htmlFor="c-terms" error={errors.paymentTermsDays} hint={tr("٠ = الدفع فوراً", "0 = pay on the spot")}>
            <TextInput id="c-terms" type="number" min={0} step="1" dir="ltr" className="num" value={f.paymentTermsDays} onChange={(e) => set("paymentTermsDays", e.target.value)} />
          </Field>
          <Field label={tr("لغة الفاتورة", "Receipt language")} htmlFor="c-lang">
            <Select id="c-lang" value={f.receiptLanguage} onChange={(e) => set("receiptLanguage", e.target.value as "ar" | "en")}>
              <option value="ar">عربي</option>
              <option value="en">English</option>
            </Select>
          </Field>
          <Field label={tr(`حد الدين (${limitEntry.unit})`, `Credit limit (${limitEntry.unit})`)} htmlFor="c-limit" error={errors.creditLimitUsd} hint={tr("٠ = بلا حد", "0 = no limit")}>
            <TextInput id="c-limit" type="number" min={0} step="1" dir="ltr" className="num" value={f.creditLimitUsd} onChange={(e) => set("creditLimitUsd", e.target.value)} />
          </Field>
          <Field label={tr("مكان أو شخص", "Place or person")} htmlFor="c-type">
            <Select id="c-type" value={f.type} onChange={(e) => set("type", e.target.value as ClientSummary["type"])}>
              <option value="business">{tr("مكان (محل، مقهى، شركة)", "A place (shop, café, company)")}</option>
              <option value="individual">{tr("شخص (فريلانسر…)", "A person (freelancer…)")}</option>
            </Select>
          </Field>
          <label className="inline-flex items-center gap-2 sm:col-span-2">
            <input type="checkbox" className="h-4 w-4 accent-ink" checked={f.creditBlock} onChange={(e) => set("creditBlock", e.target.checked)} />
            {tr("امنع الطلب بالدين إذا تجاوز الحد", "Block credit orders above the limit")}
          </label>
          <label className="inline-flex items-center gap-2 sm:col-span-2">
            <input type="checkbox" className="h-4 w-4 accent-ink" checked={f.consignment || f.dropPoint} disabled={f.dropPoint} onChange={(e) => set("consignment", e.target.checked)} />
            {tr("محل بالأمانة (بيدفع بس على اللي باعه)", "Consignment shop (pays only for what it sold)")}
          </label>
          {!client && (
            <div className="grid grid-cols-[1fr_auto] gap-2 sm:col-span-2">
              <Field label={tr("رصيد سابق (اختياري)", "Opening balance (optional)")} htmlFor="c-open" hint={tr("موجب = عليه لنا، سالب = دافع سلف", "+ owes us · − prepaid")}>
                <TextInput
                  id="c-open"
                  inputMode="decimal"
                  dir="ltr"
                  className="num"
                  placeholder="0"
                  value={opening.amount}
                  onChange={(e) => setOpening({ ...opening, amount: e.target.value })}
                />
              </Field>
              <Field label={tr("العملة", "Currency")} htmlFor="c-open-cur">
                <Select id="c-open-cur" value={opening.currency} onChange={(e) => setOpening({ ...opening, currency: e.target.value as Currency })}>
                  {(showsUsd() || opening.currency === "USD") && <option value="USD">USD</option>}
                  <option value="SYP">SYP</option>
                </Select>
              </Field>
            </div>
          )}
          {client && (
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-ink" checked={f.active} onChange={(e) => set("active", e.target.checked)} />
              {tr("فعّال", "Active")}
            </label>
          )}
        </div>
      </details>
    </Modal>
  );
}

type DropForm = { dropPoint: boolean; dropCutType: ClientSummary["dropCutType"]; dropCutValue: string; dropCutCurrency: Currency; dropMoney: ClientSummary["dropMoney"]; consignment: boolean };

/** Our own stand or fridge at this place: what the place keeps from each sale, and who holds the money. */
function DropPointFields<F extends DropForm>({ f, set, error }: { f: F; set: <K extends keyof F>(k: K, v: F[K]) => void; error?: string }) {
  const { tr } = useI18n();
  const cut = f.dropCutType;
  return (
    <div className={`rounded-xl border p-3 ${f.dropPoint ? "border-brand bg-brand/5" : "border-line bg-sunken/50"}`}>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1 h-4 w-4 accent-ink" checked={f.dropPoint} onChange={(e) => set("dropPoint", e.target.checked as F["dropPoint"])} />
        <span>
          <span className="block font-semibold">{tr("نقطة بيع إلنا (ستاند / برّاد)", "Drop point (our stand / fridge)")}</span>
          <span className="block text-sm text-muted">
            {tr(
              "منحط ساندويشاتنا بهالمكان وبتضل إلنا. المكان بياخد حصة من المبيع. سعر البيع هون بتحطّه من تبويب «الأسعار» بصفحة الزبون.",
              "We leave our sandwiches at this place and they stay ours. The place takes a share of what sells. Set the selling price here from the “Prices” tab on the client page.",
            )}
          </span>
        </span>
      </label>
      {f.dropPoint && (
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field label={tr("حصة المكان", "Place's share")} htmlFor="c-cut-type">
            <Select id="c-cut-type" value={cut} onChange={(e) => set("dropCutType", e.target.value as F["dropCutType"])}>
              <option value="pct">{tr("نسبة من المبيع ٪", "% of sales")}</option>
              <option value="piece">{tr("مبلغ ثابت عن كل قطعة", "Fixed amount per piece")}</option>
              <option value="rent">{tr("أجار شهري (منحسبه مصروف)", "Monthly rent (we pay it as an expense)")}</option>
            </Select>
          </Field>
          {cut === "pct" ? (
            <Field label={tr("النسبة ٪", "Percent %")} htmlFor="c-cut-v" error={error} hint={tr("مثلاً ١٥", "e.g. 15")}>
              <TextInput id="c-cut-v" inputMode="decimal" dir="ltr" className="num" value={f.dropCutValue} onChange={(e) => set("dropCutValue", e.target.value as F["dropCutValue"])} />
            </Field>
          ) : (
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <Field
                label={cut === "piece" ? tr("المبلغ عن كل قطعة", "Amount per piece") : tr("الأجار بالشهر", "Rent per month")}
                htmlFor="c-cut-v"
                error={error}
                hint={cut === "rent" ? tr("للتذكير فقط: سجّله بالمصاريف الشهرية", "A reminder only: add it under monthly expenses") : undefined}
              >
                <TextInput id="c-cut-v" inputMode="decimal" dir="ltr" className="num" value={f.dropCutValue} onChange={(e) => set("dropCutValue", e.target.value as F["dropCutValue"])} />
              </Field>
              <Field label={tr("العملة", "Currency")} htmlFor="c-cut-cur">
                <Select id="c-cut-cur" value={f.dropCutCurrency} onChange={(e) => set("dropCutCurrency", e.target.value as F["dropCutCurrency"])}>
                  {(showsUsd() || f.dropCutCurrency === "USD") && <option value="USD">USD</option>}
                  <option value="SYP">SYP</option>
                </Select>
              </Field>
            </div>
          )}
          <Field label={tr("حصتنا من المصاري", "Our share of the money")} htmlFor="c-drop-money" hint={f.dropMoney === "cash" ? tr("المندوب بيقبضها بكل زيارة", "The rep collects it at each visit") : tr("بيدفعوها بعدين متل أي دين", "They pay it later, like any debt")}>
            <Select id="c-drop-money" value={f.dropMoney} onChange={(e) => set("dropMoney", e.target.value as F["dropMoney"])}>
              <option value="cash">{tr("كاش بكل زيارة", "Cash at each visit")}</option>
              <option value="balance">{tr("على حسابهم", "On their account")}</option>
            </Select>
          </Field>
        </div>
      )}
    </div>
  );
}

/** Where the shop is: a written address, a Google Maps link, or a spot tapped on the map. */
function LocationField({
  address,
  mapUrl,
  at,
  error,
  onChange,
}: {
  address: string;
  mapUrl: string;
  at: LatLng | null;
  error?: string;
  onChange: (v: { address?: string; mapUrl?: string; lat?: number | null; lng?: number | null }) => void;
}) {
  const { tr, err } = useI18n();
  const toast = useToast();
  const [showMap, setShowMap] = useState(false);
  const [reading, setReading] = useState(false);
  const readLink = async (url: string) => {
    if (!url.trim()) return;
    const local = parseLatLng(url);
    if (local) return onChange(local);
    setReading(true);
    try {
      onChange(await post<LatLng>("/clients/resolve-map-link", { url }));
    } catch (e) {
      toast(err(e), "error");
    } finally {
      setReading(false);
    }
  };
  return (
    <div className="grid gap-2 rounded-xl border border-line p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="label !mb-0">{tr("الموقع (اختياري)", "Location (optional)")}</span>
        {at ? <span className="chip !bg-good/10 !text-good"><G n="check" /> {tr("محدد على الخريطة", "Pinned on the map")}</span> : <span className="text-xs text-faint">{tr("ما في دبوس بعد", "No pin yet")}</span>}
      </div>
      <TextInput
        aria-label={tr("العنوان بالتفصيل", "Address in words")}
        value={address}
        onChange={(e) => onChange({ address: e.target.value })}
        placeholder={tr("العنوان بالتفصيل: المنطقة، الشارع، جنب…", "Address in words: area, street, next to…")}
      />
      {error && <p className="text-sm text-bad">{error}</p>}
      <div className="flex gap-2">
        <TextInput
          aria-label={tr("رابط غوغل ماب", "Google Maps link")}
          dir="ltr"
          value={mapUrl}
          onChange={(e) => onChange({ mapUrl: e.target.value })}
          onPaste={(e) => void readLink(e.clipboardData.getData("text"))}
          placeholder={tr("الصق رابط غوغل ماب هون", "Paste a Google Maps link here")}
        />
        <button type="button" className="btn shrink-0" onClick={() => void readLink(mapUrl)} disabled={reading || !mapUrl.trim()}>
          {reading ? "…" : tr("اقرأ", "Read")}
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" onClick={() => setShowMap((v) => !v)}>
          <G n="pin" /> {showMap ? tr("سكّر الخريطة", "Hide map") : tr("حدد على الخريطة", "Pick on the map")}
        </button>
        {at && (
          <>
            <a className="btn" href={`https://www.google.com/maps?q=${at.lat},${at.lng}`} target="_blank" rel="noreferrer">
              {tr("افتح بغوغل ماب", "Open in Google Maps")}
            </a>
            <button type="button" className="btn btn-ghost text-bad" onClick={() => onChange({ lat: null, lng: null })}>
              {tr("امسح الدبوس", "Remove pin")}
            </button>
          </>
        )}
      </div>
      {showMap && (
        <>
          <p className="text-xs text-muted">{tr("اضغط على مكان المحل بالخريطة.", "Tap the shop's spot on the map.")}</p>
          <LazyMap className="h-72" picked={at} onPick={(p) => onChange(p)} />
        </>
      )}
    </div>
  );
}

/** Money from the client into a box (cash, Sham Cash…): pays debt or tops up the client's box. */
export function PaymentDialog({ client, onClose, onSaved }: { client: { id: string; name: string; balanceUsd: number }; onClose: () => void; onSaved: () => void }) {
  const { t, tr, pick, err, fieldErrors } = useI18n();
  const toast = useToast();
  const { s } = useAppSettings();
  const methods = useData<{ rows: PaymentMethod[] }>("/money/methods");
  const fx = useData<{ rate: number | null }>("/fx/current");
  // The row that opened this dialog can be older than the screen behind it, so ask for the balance again.
  const fresh = useData<{ client: { balanceUsd: number } }>(`/clients/${client.id}`);
  const balanceUsd = !fresh.loading && fresh.data ? fresh.data.client.balanceUsd : client.balanceUsd;
  const boxMethods = (methods.data?.rows ?? []).filter((m) => m.kind === "box" && m.active);
  // the debt as a starting amount, in the currency being typed (SYP at today's rate)
  const suggested = (usd: number, currency: Currency) => {
    const rate = fx.data?.rate ?? displayRate();
    const owed = usd < -0.009 ? (currency === "USD" ? String(Math.round(-usd * 100) / 100) : rate ? String(Math.round(-usd * rate)) : "") : "";
    return { amount: owed, kind: (usd < -0.009 ? "client_payment" : "topup") as "client_payment" | "topup" };
  };
  const startCur = startCurrency(s?.defaultCurrency);
  const [f, setF] = useState({ ...suggested(client.balanceUsd, startCur), currency: startCur, methodId: "", note: "" });
  const edited = useRef(false);
  useEffect(() => {
    if (!edited.current) setF((x) => ({ ...x, ...suggested(balanceUsd, x.currency) }));
  }, [balanceUsd, fx.data?.rate]);
  const methodId = f.methodId || boxMethods[0]?.id || "";
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const amount = num(f.amount);
  const noRate = f.currency === "SYP" && !!fx.data && !fx.data.rate;

  const save = async () => {
    setSaving(true);
    setErrors({});
    setFormError("");
    try {
      await post(`/clients/${client.id}/payments`, { ...f, methodId, amount });
      toast(tr("تم تسجيل الدفعة", "Payment recorded"));
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.issues) setErrors(fieldErrors(e));
      else setFormError(err(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={tr(`دفعة من ${client.name}`, `Payment from ${client.name}`)}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {tr("إلغاء", "Cancel")}
          </button>
          <button className="btn btn-primary" onClick={save} disabled={saving || !(amount > 0) || !methodId || noRate}>
            {saving ? tr("جارٍ الحفظ…", "Saving…") : tr("سجّل الدفعة", "Record payment")}
          </button>
        </>
      }
    >
      <div className="grid gap-3">
        <p className="text-sm text-muted">
          {tr("الرصيد الحالي:", "Current balance:")} {fresh.loading ? "…" : <BalanceText usd={balanceUsd} />}
        </p>
        {(noRate || formError) && (
          <p role="alert" className="rounded-lg bg-bad/10 px-3 py-2 text-sm text-bad">
            {noRate ? t("errors.no_rate") : formError}
          </p>
        )}
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Field label={tr("المبلغ", "Amount")} htmlFor="p-amount" error={errors.amount}>
            <TextInput id="p-amount" inputMode="decimal" dir="ltr" className="num text-lg" value={f.amount} onChange={(e) => ((edited.current = true), setF({ ...f, amount: e.target.value }))} />
          </Field>
          <Field label={tr("العملة", "Currency")} htmlFor="p-cur">
            <Select id="p-cur" value={f.currency} onChange={(e) => (setFormError(""), setF({ ...f, currency: e.target.value as Currency }))}>
              {(showsUsd() || f.currency === "USD") && <option value="USD">USD $</option>}
              <option value="SYP">SYP ل.س</option>
            </Select>
          </Field>
        </div>
        <Field label={tr("طريقة الدفع", "Paid by")} htmlFor="p-method">
          <div className="flex flex-wrap gap-2" id="p-method">
            {boxMethods.map((m) => (
              <button
                key={m.id}
                type="button"
                aria-pressed={methodId === m.id}
                className={`btn ${methodId === m.id ? "btn-primary" : ""}`}
                onClick={() => setF({ ...f, methodId: m.id })}
              >
                {pick(m)}
              </button>
            ))}
          </div>
        </Field>
        <Field label={tr("نوع الدفعة", "This money is")} htmlFor="p-kind">
          <Select id="p-kind" value={f.kind} onChange={(e) => ((edited.current = true), setF({ ...f, kind: e.target.value as "client_payment" | "topup" }))}>
            <option value="client_payment">{tr("سداد دين", "Paying their debt")}</option>
            <option value="topup">{tr("شحن رصيد مسبق", "Prepaid top-up")}</option>
          </Select>
        </Field>
        <Field label={tr("ملاحظة", "Note")} htmlFor="p-note" error={errors.note}>
          <TextInput id="p-note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

/** Correction of a client box (admin only, needs a reason, always logged). */
export function AdjustDialog({ clientId, onClose, onSaved }: { clientId: string; onClose: () => void; onSaved: () => void }) {
  const { tr, err, fieldErrors } = useI18n();
  const toast = useToast();
  const [f, setF] = useState({ amount: "", currency: startCurrency("USD"), note: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const amount = num(f.amount);
  const save = async () => {
    setErrors({});
    try {
      await post(`/clients/${clientId}/adjust`, { ...f, amount });
      toast(tr("تم التعديل", "Balance adjusted"));
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.issues) setErrors(fieldErrors(e));
      else toast(err(e), "error");
    }
  };
  return (
    <Modal
      title={tr("تعديل الرصيد", "Adjust balance")}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {tr("إلغاء", "Cancel")}
          </button>
          <button className="btn btn-primary" onClick={save} disabled={!amount || f.note.trim().length < 3}>
            {tr("حفظ", "Save")}
          </button>
        </>
      }
    >
      <div className="grid gap-3">
        <p className="text-sm text-muted">{tr("رقم موجب = لصالح الزبون، رقم سالب = دين عليه.", "Positive = in the client's favour, negative = the client owes more.")}</p>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Field label={tr("المبلغ", "Amount")} htmlFor="a-amount" error={errors.amount}>
            <TextInput id="a-amount" dir="ltr" className="num" placeholder="-5 / 5" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
          </Field>
          <Field label={tr("العملة", "Currency")} htmlFor="a-cur">
            <Select id="a-cur" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value as Currency })}>
              {(showsUsd() || f.currency === "USD") && <option value="USD">USD</option>}
              <option value="SYP">SYP</option>
            </Select>
          </Field>
        </div>
        <Field label={tr("السبب", "Reason")} htmlFor="a-note" error={errors.note}>
          <TextInput id="a-note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

/** "Owes $12.00" in red, "Prepaid $5.00", or "$0.00". */
export function BalanceText({ usd, big }: { usd: number; big?: boolean }) {
  const { tr } = useI18n();
  const size = big ? "text-3xl font-bold" : "font-semibold";
  if (usd < -0.009)
    return (
      <span className={`${size} text-bad`}>
        <span className="num ltr">{money(-usd)}</span> <span className={big ? "text-base font-semibold" : "text-xs"}>{tr("دين", "owes")}</span>
      </span>
    );
  if (usd > 0.009)
    return (
      <span className={size}>
        <span className="num ltr">{money(usd)}</span> <span className={`${big ? "text-base" : "text-xs"} font-normal text-muted`}>{tr("رصيد مسبق", "prepaid")}</span>
      </span>
    );
  return <span className={`${size} num ltr text-muted`}>{money(0)}</span>;
}
