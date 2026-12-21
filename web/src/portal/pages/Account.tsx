import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { InstallButton } from "../../components/InstallButton";
import { PushCard } from "../../components/PushCard";
import { SupportLink } from "../../components/SupportLink";
import { Field, TextInput } from "../../components/ui";
import { ApiError } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { G } from "../../components/Glyph";
import { usePortalAuth } from "../auth";
import { readSent, SignupCard, WhatsAppButton } from "./Signup";

function LangToggle() {
  const { lang } = useI18n();
  const { setLanguage } = usePortalAuth();
  return (
    <div className="inline-flex rounded-full bg-sunken p-1" role="group">
      {(["ar", "en"] as const).map((l) => (
        <button key={l} onClick={() => void setLanguage(l)} aria-pressed={lang === l} className={`min-h-10 rounded-full px-3.5 py-1 text-sm font-semibold ${lang === l ? "bg-surface text-ink shadow-sm" : "text-muted"}`}>
          {l === "ar" ? "عربي" : "EN"}
        </button>
      ))}
    </div>
  );
}

export function LoginPage({ startSignup = false }: { startSignup?: boolean }) {
  const { tr, pick, err } = useI18n();
  const { login, business } = usePortalAuth();
  const [signup, setSignupState] = useState(startSignup);
  const [sent, setSent] = useState(readSent);
  const setSignup = (on: boolean) => {
    setSignupState(on);
    setSent(readSent());
    window.history.replaceState(null, "", on ? "/portal/signup" : "/portal");
  };
  const [f, setF] = useState({ username: "", password: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(f.username.trim(), f.password);
    } catch (x) {
      setError(x instanceof ApiError && x.code === "wrong_credentials" ? tr("اسم المستخدم أو كلمة المرور غير صحيحة.", "The username or password is wrong.") : err(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="portal flex min-h-full flex-col">
      <div className="portal-hero relative overflow-hidden px-6 pb-16 pt-6 text-white">
        <div className="mx-auto flex max-w-sm justify-end">
          <LangToggle />
        </div>
        <div className="mx-auto mt-6 max-w-sm text-center">
          <img src={business?.logo || "/logo.png"} alt="" className="mx-auto h-20 w-auto rounded-2xl bg-white/95 p-2 shadow-lg" />
          <h1 className="mt-4 text-2xl font-bold">{business ? pick(business) : "JJ's"}</h1>
          <p className="mt-1 text-white/85">{tr("اطلب بسهولة وتابع طلباتك", "Order easily and follow your orders")}</p>
        </div>
      </div>
      {signup ? (
        <SignupCard onBack={() => setSignup(false)} />
      ) : (
      <form onSubmit={submit} className="relative z-10 mx-auto -mt-10 w-[calc(100%-2rem)] max-w-sm rounded-3xl bg-surface p-6 shadow-xl">
        <h2 className="mb-4 text-lg font-bold">{tr("تسجيل الدخول", "Sign in")}</h2>
        <div className="grid gap-3">
          <Field label={tr("اسم المستخدم", "Username")} htmlFor="p-user">
            <TextInput id="p-user" autoComplete="username" autoCapitalize="none" dir="ltr" className="!text-base" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
          </Field>
          <Field label={tr("كلمة المرور", "Password")} htmlFor="p-pass" error={error}>
            <TextInput id="p-pass" type="password" autoComplete="current-password" dir="ltr" className="!text-base" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          </Field>
          <button className="btn btn-primary mt-2 w-full !py-3 text-base" disabled={busy || !f.username || !f.password}>
            {busy ? "…" : tr("دخول", "Sign in")}
          </button>
        </div>
        <p className="mt-4 text-center text-sm text-faint">{tr("نسيت كلمة المرور؟ تواصل مع المحل.", "Forgot your password? Contact the shop.")}</p>
        {sent ? (
          <div className="mt-4 rounded-2xl border border-good/30 bg-good/10 p-4 text-center">
            <div className="font-bold"><G n="check" className="text-good" /> {tr(`طلبك واصل يا ${sent.name}`, `We got your request, ${sent.name}`)}</div>
            <p className="mb-3 mt-1 text-sm text-muted">{tr("ناطرين رسالتك عواتساب لنبعتلك اسم المستخدم وكلمة المرور.", "We're waiting for your WhatsApp message to send your username and password.")}</p>
            <WhatsAppButton number={business?.whatsapp ?? ""} text={sent.text} label={tr("ابعت الرسالة عواتساب", "Send the WhatsApp message")} />
          </div>
        ) : (
          <div className="mt-5 border-t border-line pt-5 text-center">
            <div className="text-sm text-muted">{tr("ما عندك حساب لسّا؟", "No account yet?")}</div>
            <button type="button" className="btn mt-2 w-full !py-3 text-base font-bold" onClick={() => setSignup(true)}>
              <G n="sparkle" className="text-brand" /> {tr("اطلب حساب جديد", "Request an account")}
            </button>
          </div>
        )}
        <SupportLink className="mt-3" />
        <InstallButton className="mt-3 w-full !py-3" />
      </form>
      )}
    </div>
  );
}

export function AccountPage() {
  const { tr } = useI18n();
  const { client, logout } = usePortalAuth();
  if (!client) return null;
  return (
    <div className="grid gap-4">
      <div className="card flex items-center gap-4 rounded-3xl p-5">
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-brand/15 text-xl font-bold text-brand">{client.name.slice(0, 1)}</span>
        <div className="min-w-0">
          <div className="truncate text-lg font-bold">{client.name}</div>
          <div className="text-sm text-faint ltr text-start">@{client.username}</div>
        </div>
      </div>
      <PushCard as="client" guideHref="/portal/install" className="!rounded-3xl" />
      <div className="card flex items-center justify-between gap-3 rounded-3xl">
        <span className="font-semibold">{tr("اللغة", "Language")}</span>
        <LangToggle />
      </div>
      <div className="card flex items-start gap-3 rounded-3xl text-sm">
        <span className="text-xl text-brand" aria-hidden>
          <G n="lock" />
        </span>
        <span className="text-muted">{tr("كلمة المرور من المحل. إذا بدك تغيّرها أو نسيتها، احكينا عواتساب.", "Your password is set by the shop. To change it or if you forgot it, message us on WhatsApp.")}</span>
      </div>
      <SupportLink className="!rounded-3xl" />
      <InstallButton className="w-full !py-3" />
      <Link to="/portal/install" className="btn w-full !py-3">
        <G n="install" /> {tr("شرح التثبيت والإشعارات", "Install & notifications guide")}
      </Link>
      <button className="btn w-full !py-3 text-bad" onClick={() => void logout()}>
        {tr("تسجيل الخروج", "Sign out")}
      </button>
    </div>
  );
}
