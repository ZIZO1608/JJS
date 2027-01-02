import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useI18n, type Lang } from "../lib/i18n";
import { SiteTourProvider } from "./SiteTourProvider";
import { tours } from "./tours";

/** The header, plus the menu bar where it is stuck under it (phones and the simple screens). */
function stuckHeight() {
  const header = document.querySelector("header")?.offsetHeight ?? 57;
  const nav = document.querySelector<HTMLElement>("nav.nav-scroll");
  return header + (nav && getComputedStyle(nav).position === "sticky" ? nav.offsetHeight : 0) + 4;
}

/**
 * "شرح البرنامج": the guided tours behind the ? button in the header (the avatar menu on phones).
 * A tour's `roles` are this person's permissions ("orders:create") plus the few words added here.
 */
export function StaffTour() {
  const { lang } = useI18n();
  const { me, can, simple, setLanguage } = useAuth();
  const navigate = useNavigate();
  // the page really on screen: the address changes first, while the next page is still loading
  const { pathname } = useLocation();
  const shown = useRef(pathname);
  useEffect(() => void (shown.current = pathname), [pathname]);
  if (!me) return null;
  const roles = [
    ...me.permissions,
    simple ? "simple" : "full",
    ...(me.role.systemKey === "admin" ? ["admin"] : []),
    // screens that change with more than one permission
    ...(!simple && can("menu", "edit") ? ["products"] : []),
    ...(can("purchasing", "create") ? [can("purchasing", "view") ? "purchases" : "purchases-only"] : []),
  ];
  return <SiteTourProvider tours={tours} lang={lang} setLang={(l) => void setLanguage(l as Lang)} role={roles} navigate={navigate} launcher={false} topOffset={stuckHeight} shownPath={() => shown.current} theme={{ accent: "rgb(var(--brand-ink))" }} />;
}
