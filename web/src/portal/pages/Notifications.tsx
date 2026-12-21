import { noEmoji } from "../../lib/format";
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Spinner } from "../../components/ui";
import { post } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { GlyphBadge, type GlyphName } from "../../components/Glyph";
import { Illus } from "../../components/Illus";
import { useData } from "../../lib/useData";
import { useAgo, useRefreshOn, type PortalNotification } from "../shared";

type Tone = "brand" | "good" | "warn" | "bad" | "mute";
const ICON: Record<string, { n: GlyphName; tone: Tone }> = {
  order_quoted: { n: "coins", tone: "brand" },
  order_accepted: { n: "check", tone: "good" },
  order_declined: { n: "x", tone: "bad" },
  order_edit_accepted: { n: "check", tone: "good" },
  order_edit_declined: { n: "pencil", tone: "bad" },
  order_delivered: { n: "party", tone: "good" },
  order_cancelled: { n: "alert", tone: "bad" },
  sub_accepted: { n: "star", tone: "good" },
  sub_declined: { n: "x", tone: "bad" },
};

export function NotificationsPage() {
  const { tr, pick } = useI18n();
  const ago = useAgo();
  const navigate = useNavigate();
  const { data, reload } = useData<{ rows: PortalNotification[]; unread: number }>("/portal/notifications");
  useRefreshOn(reload);

  // Opening the list counts as reading it (the dots stay until the next visit).
  useEffect(() => {
    if (!data?.unread) return;
    post("/portal/notifications/read", {})
      .then(() => window.dispatchEvent(new Event("portal:notifications-read")))
      .catch(() => undefined);
  }, [data?.unread]);

  if (!data) return <Spinner />;
  return (
    <div>
      <h1 className="mb-3 text-2xl font-bold">{tr("الإشعارات", "Notifications")}</h1>
      {data.rows.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-line px-4 py-10 text-center text-faint">
          <Illus name="bell" className="mb-2 h-20 w-24" />
          {tr("لا إشعارات بعد", "No notifications yet")}
        </div>
      ) : (
        <ul className="grid gap-2">
          {data.rows.map((n) => (
            <li key={n.id}>
              <button onClick={() => n.link && navigate(n.link)} className={`card flex w-full items-start gap-3 rounded-2xl p-3.5 text-start ${n.readAt ? "" : "border-brand/40 bg-brand/5"} ${n.kind === "order_quoted" && !n.readAt ? "portal-glow !border-brand" : ""}`}>
                <GlyphBadge n={ICON[n.kind]?.n ?? "bell"} tone={ICON[n.kind]?.tone ?? "mute"} />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{noEmoji(pick({ ar: n.titleAr, en: n.titleEn }))}</span>
                  {(n.bodyAr || n.bodyEn) && <span className="block text-sm text-muted">{pick({ ar: n.bodyAr, en: n.bodyEn })}</span>}
                  <span className="block text-xs text-faint">{ago(n.createdAt)}</span>
                </span>
                {!n.readAt && <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-brand" aria-label={tr("جديد", "New")} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
