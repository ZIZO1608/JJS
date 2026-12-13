import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { platform, pushState, sendTestPush, turnOffPush, turnOnPush, type PushAs, type PushState } from "../lib/push";
import { useToast } from "../lib/toast";

/**
 * "Turn on notifications 🔔" for this device, with its state: on / off / blocked / not supported,
 * and on an iPhone outside the Home Screen app, "add it to the Home Screen first".
 */
export function PushCard({
  as,
  guideHref,
  compact = false,
  hideWhenOn = false,
  onGuide,
  className = "",
}: {
  as: PushAs;
  guideHref: string;
  compact?: boolean;
  hideWhenOn?: boolean;
  onGuide?: () => void;
  className?: string;
}) {
  const { tr, err } = useI18n();
  const toast = useToast();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void pushState()
      .then((s) => alive && setState(s))
      .catch(() => alive && setState("unsupported"));
    return () => {
      alive = false;
    };
  }, []);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (x) {
      toast(err(x));
    } finally {
      setBusy(false);
    }
  };
  const on = () =>
    run(async () => {
      const s = await turnOnPush(as);
      setState(s);
      if (s === "on") toast(tr("تمام ✓ رح توصلك الإشعارات على هالجهاز", "Done ✓ this device will get notifications"));
    });
  const off = () => run(async () => setState(await turnOffPush(as)));
  const test = () =>
    run(async () => {
      await sendTestPush(as);
      toast(tr("انبعت إشعار تجربة، لازم يوصلك هلق 🔔", "Test sent, it should arrive in a moment 🔔"));
    });

  if (state === null || (hideWhenOn && state === "on")) return null;
  const pad = compact ? "p-3 text-sm" : "p-4";
  const guide = (
    <Link to={guideHref} onClick={onGuide} className="font-semibold text-brand underline-offset-2 hover:underline">
      {tr("شوف الشرح خطوة بخطوة", "See the step-by-step guide")}
    </Link>
  );
  const box = (emoji: string, title: string, body: ReactNode, tone = "bg-sunken/70") => (
    <div className={`flex items-start gap-3 rounded-2xl ${tone} ${pad} ${className}`}>
      <span className={compact ? "text-xl" : "text-2xl"} aria-hidden>
        {emoji}
      </span>
      <div className="min-w-0 flex-1">
        <div className="font-bold">{title}</div>
        <div className="mt-0.5 text-muted">{body}</div>
      </div>
    </div>
  );

  if (state === "needs-install")
    return box(
      "📲",
      tr("أول شي ضيف التطبيق على الشاشة الرئيسية", "First add the app to your Home Screen"),
      <>
        {tr(
          "على الآيفون الإشعارات بتشتغل بس لما تفتح التطبيق من أيقونته على الشاشة الرئيسية. ",
          "On iPhone, notifications only work when you open the app from its Home Screen icon. ",
        )}
        {guide}
      </>,
    );
  if (state === "unsupported")
    return box(
      "🔕",
      tr("هالمتصفح ما بيدعم الإشعارات", "This browser can't show notifications"),
      <>
        {tr("جرّب Chrome على أندرويد أو الكمبيوتر. ", "Try Chrome on Android or a computer. ")}
        {guide}
      </>,
    );
  if (state === "blocked") {
    const how =
      platform() === "ios"
        ? tr("افتح الإعدادات ← الإشعارات ← JJ's ← فعّل «السماح بالإشعارات».", "Open Settings → Notifications → JJ's → turn on Allow Notifications.")
        : platform() === "android"
          ? tr("اضغط مطوّل على أيقونة JJ's ← معلومات التطبيق ← الإشعارات ← شغّلها.", "Long-press the JJ's icon → App info → Notifications → turn them on.")
          : tr("اضغط على القفل 🔒 جنب العنوان ← الإشعارات ← سماح، وبعدين حدّث الصفحة.", "Click the lock 🔒 next to the address → Notifications → Allow, then reload the page.");
    return box(
      "🚫",
      tr("الإشعارات مسكّرة على هالجهاز", "Notifications are blocked on this device"),
      <>
        {how} {guide}
      </>,
      "bg-bad/10",
    );
  }
  if (state === "off")
    return (
      <div className={`rounded-2xl border-2 border-brand/40 bg-brand/5 ${pad} ${className}`}>
        <div className="flex items-start gap-3">
          <span className={compact ? "text-xl" : "text-2xl"} aria-hidden>
            🔔
          </span>
          <div className="min-w-0 flex-1">
            <div className="font-bold">{tr("خلّي الإشعارات توصلك", "Get notified")}</div>
            <div className="mt-0.5 text-muted">
              {as === "client"
                ? tr(
                    "بيرن تلفونك لما تجهز أسعارك أو يتحرك طلبك، حتى لو التطبيق مسكّر.",
                    "Your phone rings when your prices are ready or your order moves, even with the app closed.",
                  )
                : tr("بيرن الجهاز لما يجي طلب جديد من زبون، حتى لو التطبيق مسكّر.", "This device rings when a client sends a new order, even with the app closed.")}
            </div>
          </div>
        </div>
        <button className={`btn btn-primary mt-3 w-full ${compact ? "" : "!py-3 text-base"}`} disabled={busy} onClick={() => void on()}>
          {busy ? "…" : tr("شغّل الإشعارات 🔔", "Turn on notifications 🔔")}
        </button>
      </div>
    );
  return (
    <div className={`rounded-2xl bg-good/10 ${pad} ${className}`}>
      <div className="flex items-center gap-3">
        <span className={compact ? "text-xl" : "text-2xl"} aria-hidden>
          ✅
        </span>
        <div className="min-w-0 flex-1 font-bold">{tr("الإشعارات شغّالة على هالجهاز", "Notifications are on for this device")}</div>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className="btn" disabled={busy} onClick={() => void test()}>
          {tr("ابعتلي تجربة", "Send me a test")}
        </button>
        <button className="btn btn-ghost text-muted" disabled={busy} onClick={() => void off()}>
          {tr("وقّفها", "Turn off")}
        </button>
      </div>
    </div>
  );
}
