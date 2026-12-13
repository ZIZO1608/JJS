import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ConfirmDialog, Field, Modal, Spinner, TextInput } from "../../components/ui";
import { ApiError, get, post } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { useToast } from "../../lib/toast";
import { useData } from "../../lib/useData";
import { waLink } from "../distribution/common";
import { CredentialsDialog, type PortalCredentials } from "./PortalAccess";

interface Match {
  id: string;
  name: string;
  phone: string;
  hasLogin: boolean;
}
export interface SignupRequest {
  id: string;
  type: "business" | "individual";
  name: string;
  businessName: string;
  phone: string;
  area: string;
  note: string;
  lat: number | null;
  lng: number | null;
  language: "ar" | "en";
  createdAt: string;
  updatedAt: string;
  matches: Match[];
}

const when = (iso: string, lang: string) => new Date(iso).toLocaleString(lang === "ar" ? "ar-SY" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** "Account requests" from the portal login screen, at the top of the Clients page. Hidden when there are none. */
export function SignupRequests({ onCreated }: { onCreated: () => void }) {
  const { tr, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data, reload } = useData<{ rows: SignupRequest[] }>("/clients/signup-requests");
  const [approving, setApproving] = useState<SignupRequest | null>(null);
  const [declining, setDeclining] = useState<SignupRequest | null>(null);
  const [made, setMade] = useState<{ credentials: PortalCredentials; name: string; phone: string; mustChange: boolean; clientId: string } | null>(null);

  // opened from the notification: /clients?signup=<id>
  const wanted = params.get("signup");
  useEffect(() => {
    if (!wanted || !data) return;
    const r = data.rows.find((x) => x.id === wanted);
    if (r && can("clients", "create")) setApproving(r);
    params.delete("signup");
    setParams(params, { replace: true });
  }, [wanted, data, params, setParams, can]);

  const done = made && (
    <CredentialsDialog
      credentials={made.credentials}
      clientName={made.name}
      phone={made.phone}
      mustChange={made.mustChange}
      onClose={() => {
        const id = made.clientId;
        setMade(null);
        navigate(`/clients/${id}`);
      }}
    />
  );
  if (!data || data.rows.length === 0) return done || null;

  const decline = async (r: SignupRequest) => {
    try {
      await post(`/clients/signup-requests/${r.id}/decline`);
      toast(tr("انرفض الطلب", "Request declined"));
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  return (
    <section className="mb-4 overflow-hidden rounded-2xl border-2 border-brand/40 bg-brand/5">
      <div className="flex items-center gap-2 border-b border-brand/20 px-4 py-3">
        <span className="text-xl" aria-hidden>
          ✨
        </span>
        <h2 className="font-bold">{tr("طلبات حسابات جديدة", "New account requests")}</h2>
        <span className="chip num">{data.rows.length}</span>
        <span className="ms-auto hidden text-xs text-muted sm:block">{tr("من شاشة دخول البوابة", "From the portal sign-in screen")}</span>
      </div>
      <ul className="divide-y divide-brand/10">
        {data.rows.map((r) => {
          const hello = tr(`أهلاً ${r.name} 👋 وصلنا طلبك لحساب على تطبيق JJ's، عم نجهّزلك ياه هلق.`, `Hi ${r.name} 👋 we got your request for a JJ's account and we're setting it up now.`);
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface text-xl shadow-sm" aria-hidden>
                {r.type === "business" ? "🏪" : "👤"}
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-semibold">
                  {r.businessName ? (
                    <>
                      {r.businessName} <span className="font-normal text-muted">· {r.name}</span>
                    </>
                  ) : (
                    r.name
                  )}
                </div>
                <div className="flex flex-wrap gap-x-2 text-xs text-muted">
                  <span className="num ltr">{r.phone}</span>
                  {r.area && <span>· {r.area}</span>}
                  {r.lat != null && r.lng != null && (
                    <a className="text-brand underline" href={`https://maps.google.com/?q=${r.lat},${r.lng}`} target="_blank" rel="noreferrer">
                      · 📍 {tr("الموقع", "location")}
                    </a>
                  )}
                  <span>· {when(r.updatedAt, lang)}</span>
                </div>
                {r.note && <div className="mt-0.5 text-sm">“{r.note}”</div>}
                {r.matches.length > 0 && (
                  <div className="mt-1 text-xs font-semibold text-warn">
                    ⚠️ {tr("نفس الرقم عند:", "Same number as:")} {r.matches.map((m) => `${m.name}${m.hasLogin ? tr(" (عنده دخول)", " (has a login)") : ""}`).join("، ")}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <a className="btn px-3 py-1.5 text-sm" href={waLink(r.phone, hello)} target="_blank" rel="noreferrer">
                  💬 {tr("واتساب", "WhatsApp")}
                </a>
                {can("clients", "create") && (
                  <>
                    <button className="btn btn-primary px-3 py-1.5 text-sm" onClick={() => setApproving(r)}>
                      ✅ {tr("اعمل الحساب", "Create login")}
                    </button>
                    <button className="btn btn-ghost px-3 py-1.5 text-sm text-bad" onClick={() => setDeclining(r)} aria-label={tr("رفض", "Decline")}>
                      ✕
                    </button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {approving && (
        <ApproveDialog
          request={approving}
          onClose={() => setApproving(null)}
          onDone={(m) => {
            setApproving(null);
            setMade(m);
            reload();
            onCreated();
          }}
        />
      )}
      {declining && <ConfirmDialog text={tr(`ترفض طلب ${declining.businessName || declining.name}؟`, `Decline the request from ${declining.businessName || declining.name}?`)} onConfirm={() => void decline(declining)} onClose={() => setDeclining(null)} />}
      {done}
    </section>
  );
}

function ApproveDialog({ request: r, onClose, onDone }: { request: SignupRequest; onClose: () => void; onDone: (m: { credentials: PortalCredentials; name: string; phone: string; mustChange: boolean; clientId: string }) => void }) {
  const { tr, err } = useI18n();
  const toast = useToast();
  const linkable = r.matches.filter((m) => !m.hasLogin);
  const [target, setTarget] = useState<string>(""); // "" = new client, else an existing client's id
  const [f, setF] = useState({ type: r.type, name: r.businessName || r.name, contactPerson: r.businessName ? r.name : "", phone: r.phone, address: r.area });
  const [login, setLogin] = useState({ username: "", password: "" });
  const [mustChange, setMustChange] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const suggest = async (keepUser = false) => {
    const s = await get<{ username: string; password: string }>(`/clients/signup-requests/${r.id}/suggest`);
    setLogin((x) => ({ username: keepUser && x.username ? x.username : s.username, password: s.password }));
  };
  useEffect(() => {
    suggest()
      .catch(() => undefined)
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const okUser = /^[a-zA-Z0-9._-]{3,40}$/.test(login.username.trim());
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const body = {
        clientId: target || null,
        username: login.username.trim(),
        password: login.password,
        mustChangePassword: mustChange,
        type: f.type,
        name: f.name.trim(),
        contactPerson: f.contactPerson.trim(),
        phone: f.phone.trim(),
        address: f.address.trim(),
        lat: r.lat,
        lng: r.lng,
        receiptLanguage: r.language,
      };
      const out = await post<{ clientId: string; credentials: PortalCredentials }>(`/clients/signup-requests/${r.id}/approve`, body);
      toast(tr("صار عنده حساب ✓", "Login created ✓"));
      const existing = r.matches.find((m) => m.id === target);
      onDone({ credentials: out.credentials, name: existing?.name ?? f.name.trim(), phone: f.phone.trim() || r.phone, mustChange, clientId: out.clientId });
    } catch (e) {
      setError(e instanceof ApiError && e.code === "duplicate" ? tr("اسم المستخدم مأخوذ، جرّب غيره.", "That username is taken, try another.") : err(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={tr("اعمل حساب للزبون", "Create the client's login")}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {tr("إلغاء", "Cancel")}
          </button>
          <button className="btn btn-primary" onClick={() => void save()} disabled={saving || loading || !okUser || login.password.length < 6 || (!target && !f.name.trim())}>
            {saving ? tr("جارٍ الحفظ…", "Saving…") : tr("✅ اعمل الحساب", "✅ Create login")}
          </button>
        </>
      }
    >
      {loading ? (
        <Spinner />
      ) : (
        <div className="grid gap-4">
          {linkable.length > 0 && (
            <fieldset className="grid gap-2 rounded-xl border border-warn/40 bg-warn/10 p-3 text-sm">
              <legend className="px-1 font-semibold">{tr("هالرقم موجود عند زبون عندك", "This number belongs to a client you have")}</legend>
              {linkable.map((m) => (
                <label key={m.id} className="flex items-center gap-2">
                  <input type="radio" name="target" checked={target === m.id} onChange={() => setTarget(m.id)} />
                  {tr(`اعطي ${m.name} دخول للبوابة`, `Give ${m.name} a portal login`)} <span className="num ltr text-muted">{m.phone}</span>
                </label>
              ))}
              <label className="flex items-center gap-2">
                <input type="radio" name="target" checked={target === ""} onChange={() => setTarget("")} />
                {tr("لا، هاد زبون جديد", "No, this is a new client")}
              </label>
            </fieldset>
          )}

          {!target && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex gap-2 sm:col-span-2" role="group">
                {(["business", "individual"] as const).map((k) => (
                  <button key={k} type="button" className={`btn flex-1 ${f.type === k ? "btn-primary" : ""}`} aria-pressed={f.type === k} onClick={() => set("type", k)}>
                    {k === "business" ? tr("🏪 محل", "🏪 Business") : tr("👤 فرد", "👤 Individual")}
                  </button>
                ))}
              </div>
              <Field label={f.type === "business" ? tr("اسم المحل", "Business name") : tr("الاسم", "Name")} htmlFor="sa-name">
                <TextInput id="sa-name" value={f.name} onChange={(e) => set("name", e.target.value)} />
              </Field>
              {f.type === "business" && (
                <Field label={tr("الشخص المسؤول", "Contact person")} htmlFor="sa-contact">
                  <TextInput id="sa-contact" value={f.contactPerson} onChange={(e) => set("contactPerson", e.target.value)} />
                </Field>
              )}
              <Field label={tr("الهاتف", "Phone")} htmlFor="sa-phone">
                <TextInput id="sa-phone" dir="ltr" value={f.phone} onChange={(e) => set("phone", e.target.value)} />
              </Field>
              <Field label={tr("العنوان", "Address")} htmlFor="sa-addr">
                <TextInput id="sa-addr" value={f.address} onChange={(e) => set("address", e.target.value)} />
              </Field>
            </div>
          )}

          <div className="grid gap-3 rounded-xl border border-line bg-sunken/40 p-4 sm:grid-cols-2">
            <div className="font-semibold sm:col-span-2">🔐 {tr("بيانات الدخول", "Sign-in details")}</div>
            <Field label={tr("اسم المستخدم", "Username")} htmlFor="sa-user" hint={tr("أحرف إنكليزية وأرقام", "English letters and numbers")}>
              <TextInput id="sa-user" dir="ltr" autoCapitalize="none" value={login.username} onChange={(e) => setLogin({ ...login, username: e.target.value })} />
            </Field>
            <Field label={tr("كلمة المرور", "Password")} htmlFor="sa-pass" hint={tr("6 أحرف على الأقل", "At least 6 characters")}>
              <div className="flex gap-2">
                <TextInput id="sa-pass" dir="ltr" autoComplete="off" value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} />
                <button type="button" className="btn px-3" title={tr("كلمة مرور جديدة", "New password")} aria-label={tr("كلمة مرور جديدة", "New password")} onClick={() => void suggest(true)}>
                  🎲
                </button>
              </div>
            </Field>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" checked={mustChange} onChange={(e) => setMustChange(e.target.checked)} />
              {tr("يختار كلمة مرور خاصة فيه أول ما يفوت", "They choose their own password on first sign-in")}
            </label>
          </div>
          {error && <p className="rounded-xl bg-bad/10 px-3 py-2 text-sm text-bad">{error}</p>}
        </div>
      )}
    </Modal>
  );
}
