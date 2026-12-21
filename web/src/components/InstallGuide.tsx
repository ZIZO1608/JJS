import { useState, type ReactNode } from "react";
import { useI18n } from "../lib/i18n";
import { isStandalone, platform, type Platform, type PushAs } from "../lib/push";
import { useInstall } from "./InstallButton";
import { PushCard } from "./PushCard";
import { G, GlyphBadge, type GlyphName } from "./Glyph";
import { Illus } from "./Illus";

/** Safari's share button, drawn so people recognise it. */
const ShareGlyph = () => (
  <svg
    viewBox="0 0 24 24"
    className="inline h-5 w-5 align-[-3px] text-[#0a84ff]"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-label="Share"
  >
    <path d="M12 3v12M8 7l4-4 4 4M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
  </svg>
);
const Key = ({ children }: { children: ReactNode }) => (
  <span className="mx-0.5 inline-block rounded-md border border-line bg-surface px-1.5 py-0.5 text-[0.9em] font-semibold shadow-sm">{children}</span>
);

interface Step {
  icon: ReactNode;
  text: ReactNode;
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="grid gap-2">
      {steps.map((s, i) => (
        <li key={i} className="flex items-center gap-3 rounded-2xl bg-sunken/60 p-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand text-sm font-bold text-white num">{i + 1}</span>
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface text-xl text-brand shadow-sm" aria-hidden>
            {s.icon}
          </span>
          <span className="min-w-0 flex-1 leading-relaxed">{s.text}</span>
        </li>
      ))}
    </ol>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-4">
      <h3 className="mb-2 font-bold">{title}</h3>
      {children}
    </div>
  );
}

/**
 * How to put the app on a phone or computer and turn notifications on (and back on when blocked).
 * The section for the device in hand opens first. Used by staff (/install-guide) and clients (/portal/install).
 */
/** `push={false}` before sign-in: notifications need a login, so only the install steps show. */
export function InstallGuide({ as, push = true }: { as: PushAs; push?: boolean }) {
  const { tr } = useI18n();
  const here = platform();
  const [open, setOpen] = useState<Platform | null>(here);
  const { installed, install } = useInstall();
  const appName = as === "client" ? "JJ's" : "JJ's ERP";
  const arrow = tr("←", "→");

  const sections: { id: Platform; glyph: GlyphName; title: string; body: ReactNode }[] = [
    {
      id: "ios",
      glyph: "mobile",
      title: tr("آيفون / آيباد", "iPhone / iPad"),
      body: (
        <>
          <p className="rounded-2xl bg-warn/10 p-3 text-sm">
            {tr(
              "مهم: على الآيفون الإشعارات بتشتغل بس إذا فتحت التطبيق من أيقونته على الشاشة الرئيسية (iOS 16.4 أو أحدث).",
              "Important: on iPhone, notifications only work when you open the app from its Home Screen icon (iOS 16.4 or newer).",
            )}
          </p>
          <Part title={tr("ثبّت التطبيق", "Install the app")}>
            <Steps
              steps={[
                { icon: <G n="compass" />, text: tr("افتح الموقع بمتصفح Safari (مو Chrome).", "Open this site in Safari (not Chrome).") },
                {
                  icon: <ShareGlyph />,
                  text: (
                    <>
                      {tr("اضغط زر المشاركة", "Tap the Share button")} <ShareGlyph /> {tr("تحت الشاشة.", "at the bottom of the screen.")}
                    </>
                  ),
                },
                {
                  icon: <G n="plus" />,
                  text: (
                    <>
                      {tr("انزل لتحت واختار", "Scroll down and choose")} <Key>{tr("إضافة إلى الشاشة الرئيسية", "Add to Home Screen")}</Key>
                    </>
                  ),
                },
                {
                  icon: <G n="check" />,
                  text: (
                    <>
                      {tr("اضغط", "Tap")} <Key>{tr("إضافة", "Add")}</Key>{" "}
                      {tr(`فوق — بتطلع أيقونة ${appName} على شاشتك.`, `at the top — the ${appName} icon appears on your screen.`)}
                    </>
                  ),
                },
              ]}
            />
          </Part>
          <Part title={tr("شغّل الإشعارات", "Turn on notifications")}>
            <Steps
              steps={[
                { icon: <G n="tap" />, text: tr(`سكّر Safari وافتح التطبيق من أيقونة ${appName} الجديدة.`, `Close Safari and open the app from the new ${appName} icon.`) },
                {
                  icon: <G n="bell" />,
                  text: (
                    <>
                      {tr("اضغط", "Tap")} <Key>
                        <G n="bell" /> {tr("شغّل الإشعارات", "Turn on notifications")}
                      </Key>{" "}
                      {tr(as === "client" ? "بصفحة حسابي." : "من جرس الإشعارات فوق.", as === "client" ? "on the Account page." : "in the bell menu at the top.")}
                    </>
                  ),
                },
                {
                  icon: <G n="thumb" />,
                  text: (
                    <>
                      {tr("لما يسألك الآيفون اضغط", "When the iPhone asks, tap")} <Key>{tr("السماح", "Allow")}</Key>
                    </>
                  ),
                },
              ]}
            />
          </Part>
          <Part title={tr("إذا كانت الإشعارات مسكّرة", "If notifications are blocked")}>
            <Steps
              steps={[
                {
                  icon: <G n="gear" />,
                  text: (
                    <>
                      {tr("افتح", "Open")} <Key>{tr("الإعدادات", "Settings")}</Key> {arrow} <Key>{tr("الإشعارات", "Notifications")}</Key>
                    </>
                  ),
                },
                { icon: <G n="search" />, text: tr(`دوّر على ${appName} بالقائمة واضغط عليه.`, `Find ${appName} in the list and tap it.`) },
                {
                  icon: <G n="check" />,
                  text: (
                    <>
                      {tr("شغّل", "Turn on")} <Key>{tr("السماح بالإشعارات", "Allow Notifications")}</Key> {tr("وشغّل الأصوات كمان.", "and Sounds too.")}
                    </>
                  ),
                },
              ]}
            />
          </Part>
        </>
      ),
    },
    {
      id: "android",
      glyph: "mobile",
      title: tr("أندرويد", "Android"),
      body: (
        <>
          <Part title={tr("ثبّت التطبيق", "Install the app")}>
            <Steps
              steps={[
                { icon: <G n="globe" />, text: tr("افتح الموقع بمتصفح Chrome.", "Open this site in Chrome.") },
                {
                  icon: "⋮",
                  text: (
                    <>
                      {tr("اضغط القائمة", "Tap the menu")} <Key>⋮</Key> {tr("فوق على اليمين.", "at the top right.")}
                    </>
                  ),
                },
                {
                  icon: <G n="install" />,
                  text: (
                    <>
                      {tr("اختار", "Choose")} <Key>{tr("تثبيت التطبيق", "Install app")}</Key> {tr("أو", "or")} <Key>{tr("إضافة إلى الشاشة الرئيسية", "Add to Home screen")}</Key>
                    </>
                  ),
                },
                {
                  icon: <G n="check" />,
                  text: (
                    <>
                      {tr("اضغط", "Tap")} <Key>{tr("تثبيت", "Install")}</Key> {tr(`— بتطلع أيقونة ${appName} بين تطبيقاتك.`, `— the ${appName} icon appears with your apps.`)}
                    </>
                  ),
                },
              ]}
            />
          </Part>
          <Part title={tr("شغّل الإشعارات", "Turn on notifications")}>
            <Steps
              steps={[
                { icon: <G n="tap" />, text: tr(`افتح التطبيق من أيقونة ${appName}.`, `Open the app from the ${appName} icon.`) },
                {
                  icon: <G n="bell" />,
                  text: (
                    <>
                      {tr("اضغط", "Tap")} <Key>
                        <G n="bell" /> {tr("شغّل الإشعارات", "Turn on notifications")}
                      </Key>{" "}
                      {tr(as === "client" ? "بصفحة حسابي." : "من جرس الإشعارات فوق.", as === "client" ? "on the Account page." : "in the bell menu at the top.")}
                    </>
                  ),
                },
                {
                  icon: <G n="thumb" />,
                  text: (
                    <>
                      {tr("لما يسألك التلفون اضغط", "When the phone asks, tap")} <Key>{tr("سماح", "Allow")}</Key>
                    </>
                  ),
                },
              ]}
            />
          </Part>
          <Part title={tr("إذا كانت الإشعارات مسكّرة", "If notifications are blocked")}>
            <Steps
              steps={[
                {
                  icon: <G n="tap" />,
                  text: (
                    <>
                      {tr(`اضغط مطوّل على أيقونة ${appName} واختار`, `Long-press the ${appName} icon and choose`)} <Key>{tr("معلومات التطبيق", "App info")}</Key> ⓘ
                    </>
                  ),
                },
                {
                  icon: <G n="bell" />,
                  text: (
                    <>
                      {tr("ادخل على", "Open")} <Key>{tr("الإشعارات", "Notifications")}</Key> {tr("وشغّلها كلها.", "and turn them all on.")}
                    </>
                  ),
                },
                {
                  icon: <G n="globe" />,
                  text: (
                    <>
                      {tr("أو من Chrome: القفل", "Or in Chrome: the lock")} <G n="lock" /> {tr("جنب العنوان", "next to the address")} {arrow} <Key>{tr("الأذونات", "Permissions")}</Key> {arrow}{" "}
                      <Key>{tr("الإشعارات", "Notifications")}</Key> {arrow} <Key>{tr("سماح", "Allow")}</Key>
                    </>
                  ),
                },
              ]}
            />
          </Part>
        </>
      ),
    },
    {
      id: "desktop",
      glyph: "laptop",
      title: tr("الكمبيوتر", "Computer"),
      body: (
        <>
          <Part title={tr("ثبّت التطبيق", "Install the app")}>
            <Steps
              steps={[
                { icon: <G n="globe" />, text: tr("افتح الموقع بمتصفح Chrome أو Edge.", "Open this site in Chrome or Edge.") },
                {
                  icon: <G n="monitor" />,
                  text: (
                    <>
                      {tr("اضغط أيقونة التثبيت", "Click the install icon")} <Key>⊕ / <G n="download" /></Key> {tr("بآخر شريط العنوان، أو القائمة", "at the end of the address bar, or the menu")}{" "}
                      <Key>⋮</Key>
                    </>
                  ),
                },
                {
                  icon: <G n="download" />,
                  text: (
                    <>
                      {tr("اختار", "Choose")} <Key>{tr(`تثبيت ${appName}`, `Install ${appName}`)}</Key>
                    </>
                  ),
                },
                { icon: <G n="check" />, text: tr("بيفتح كبرنامج لحاله، وبتطلع أيقونته على سطح المكتب.", "It opens as its own app, with an icon on the desktop.") },
              ]}
            />
          </Part>
          <Part title={tr("شغّل الإشعارات", "Turn on notifications")}>
            <Steps
              steps={[
                {
                  icon: <G n="bell" />,
                  text: (
                    <>
                      {tr("اضغط", "Click")} <Key>
                        <G n="bell" /> {tr("شغّل الإشعارات", "Turn on notifications")}
                      </Key>{" "}
                      {tr(as === "client" ? "بصفحة حسابي." : "من جرس الإشعارات فوق.", as === "client" ? "on the Account page." : "in the bell menu at the top.")}
                    </>
                  ),
                },
                {
                  icon: <G n="thumb" />,
                  text: (
                    <>
                      {tr("لما يسألك المتصفح اضغط", "When the browser asks, click")} <Key>{tr("سماح", "Allow")}</Key>
                    </>
                  ),
                },
                {
                  icon: <G n="speaker" />,
                  text: tr("خلّي صوت الكمبيوتر شغّال، وبويندوز تأكد إنو «عدم الإزعاج» مطفي.", "Keep the computer's sound on, and on Windows make sure Do Not Disturb is off."),
                },
              ]}
            />
          </Part>
          <Part title={tr("إذا كانت الإشعارات مسكّرة", "If notifications are blocked")}>
            <Steps
              steps={[
                {
                  icon: <G n="lock" />,
                  text: (
                    <>
                      {tr("اضغط على القفل", "Click the lock")} <G n="lock" /> {tr("(أو", "(or")} <G n="gear" />{tr(") جنب عنوان الموقع.", ") next to the site address.")}
                    </>
                  ),
                },
                {
                  icon: <G n="bell" />,
                  text: (
                    <>
                      {tr("حط", "Set")} <Key>{tr("الإشعارات", "Notifications")}</Key> {tr("على", "to")} <Key>{tr("سماح", "Allow")}</Key>
                    </>
                  ),
                },
                { icon: <G n="refresh" />, text: tr("حدّث الصفحة واضغط «شغّل الإشعارات» مرة تانية.", "Reload the page and click “Turn on notifications” again.") },
              ]}
            />
          </Part>
        </>
      ),
    },
  ];
  // the device in hand first
  const ordered = [...sections.filter((s) => s.id === here), ...sections.filter((s) => s.id !== here)];

  return (
    <div className="mx-auto grid max-w-xl gap-4">
      <div className="text-center">
        <Illus name="install" className="h-24 w-28" />
        <h1 className="mt-2 text-xl font-bold">{tr("ثبّت التطبيق وشغّل الإشعارات", "Install the app and turn on notifications")}</h1>
        <p className="mt-1 text-muted">{tr("خطوات بسيطة، دقيقة وحدة بتخلص.", "A few simple steps, done in a minute.")}</p>
      </div>

      {!installed && here !== "ios" && (
        <button className="btn btn-primary w-full !py-3 text-base" onClick={() => void install()}>
          {tr("ثبّت التطبيق هلق", "Install the app now")}
        </button>
      )}
      {push && (isStandalone() || here !== "ios") && <PushCard as={as} guideHref={as === "client" ? "/portal/install" : "/install-guide"} />}

      {ordered.map((s) => (
        <section key={s.id} className="card rounded-3xl !p-0">
          <button className="flex w-full items-center gap-3 p-4 text-start" onClick={() => setOpen(open === s.id ? null : s.id)} aria-expanded={open === s.id}>
            <GlyphBadge n={s.glyph} tone={s.id === here ? "brand" : "mute"} className="!h-11 !w-11 !text-xl" />
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-bold">{s.title}</span>
              {s.id === here && <span className="block text-xs font-semibold text-brand">{tr("جهازك هذا", "This device")}</span>}
            </span>
            <span className="text-xl text-faint" aria-hidden>
              {open === s.id ? "−" : "+"}
            </span>
          </button>
          {open === s.id && <div className="border-t border-line px-4 pb-4">{s.body}</div>}
        </section>
      ))}
    </div>
  );
}
