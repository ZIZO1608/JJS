"use client"; // needed by Next.js, ignored elsewhere
import { useEffect, useRef } from "react";
import "./site-tour.js";
import type { TourConfig, TourDefinition } from "./site-tour";

type Props = Omit<TourConfig, "tours" | "lang" | "role" | "navigate" | "setLang"> & {
  tours: TourDefinition[];
  lang: string;
  /** The site's own language switch, e.g. (l) => i18n.changeLanguage(l). Must stay given or stay absent. */
  setLang?: (lang: string) => void;
  role?: string | string[] | null;
  navigate: (path: string) => void;
};

/** Mount once, inside the router and the auth provider. Renders nothing itself. */
export function SiteTourProvider({ tours, lang, setLang, role, navigate, ...rest }: Props) {
  // The tour reads the latest values through this ref, so a language or role change never restarts it.
  const live = useRef({ lang, setLang, role, navigate });
  live.current = { lang, setLang, role, navigate };

  useEffect(() => {
    window.SiteTour.init({
      ...rest,
      tours,
      lang: () => live.current.lang,
      setLang: setLang && ((l) => live.current.setLang?.(l)),
      role: () => live.current.role ?? null,
      navigate: (p) => live.current.navigate(p),
    });
    return () => window.SiteTour.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tours]); // keep `tours` a module-level constant

  const roleKey = Array.isArray(role) ? role.join() : role;
  useEffect(() => window.SiteTour.refresh(), [lang, roleKey]);
  return null;
}
