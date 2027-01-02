// Types for site-tour.js. Keep this file next to it.
export type Text = string | Record<string, string>; // "Orders" or { en: "Orders", ar: "الطلبات" }

export interface TourTools {
  /** Click something harmless (a tab, a menu) and wait a moment. */
  click(selector: string): Promise<Element | null>;
  wait(selector: string, ms?: number): Promise<Element | null>;
  find(selector: string): Element | null;
  sleep(ms: number): Promise<void>;
}

export interface TourStep {
  /** Best: '[data-tour="orders-search"]'. Leave out for a centred card (welcome, goodbye). */
  target?: string | (() => Element | null);
  /** Page this step lives on. Falls back to the tour's path. "/orders/:id" matches any order but can't be opened by itself. */
  path?: string;
  title: Text;
  text: Text;
  /** Spoken instead of title + text, when the ear needs other words than the eye. */
  say?: Text;
  /** Recorded voice, per language: { ar: "/tour/ar/orders-1.mp3" }. Wins over the browser voice. */
  audio?: Text;
  image?: Text;
  placement?: "top" | "bottom" | "start" | "end";
  padding?: number;
  /** Button that shows the target when it is hidden: phone menu, tab, accordion. Clicked only if needed, and closed again after. */
  reveal?: string;
  revealDelay?: number;
  /** Button that hides it again, if that is not the same one. */
  conceal?: string;
  /** The user's own click on the target moves the tour on. Only on harmless controls. */
  advanceOn?: "click" | "change";
  advanceDelay?: number;
  hint?: Text;
  /** Let the user use the target while the step is open. */
  interactive?: boolean;
  /** No warning if missing (an empty list, a plan feature). */
  optional?: boolean;
  /** How long to wait for the target, in ms. Default 6000. */
  wait?: number;
  roles?: string[];
  when?: () => boolean;
  before?: (t: TourTools) => void | Promise<void>;
  after?: (t: TourTools) => void | Promise<void>;
}

export interface TourDefinition {
  id: string;
  title: Text;
  description?: Text;
  path?: string;
  /** Offer it only under this address: "/admin". */
  area?: string;
  roles?: string[];
  when?: () => boolean;
  steps: TourStep[];
}

export interface TourEvent {
  type: "start" | "step" | "finish" | "stop" | "issue";
  tour: string; index: number; total?: number; ms?: number; reason?: string; message?: string; target?: string; path?: string;
}

export interface TourConfig {
  tours: TourDefinition[];
  lang?: string | (() => string);
  /** Languages offered by the switch inside the tour. Default: every language in which all texts exist. false hides the switch. */
  languages?: string[] | false;
  /** Changes the whole site's language. With it the tour's switch changes the site too; without it only the tour changes. */
  setLang?: (lang: string) => void;
  role?: string | string[] | null | (() => string | string[] | null | undefined);
  /** The router's push. Without it the tour loads pages normally and carries on after the reload. */
  navigate?: (path: string) => void;
  /** Height in px of what stays stuck to the top of the page, so nothing explained hides under it. Default 70. */
  topOffset?: number | (() => number);
  /** The path of the page really on screen, when the address changes before the page does (lazy routes). */
  shownPath?: () => string;
  /** Prefix when the app is served from a sub-folder: "/shop". */
  base?: string;
  launcher?: false | { label?: Text; position?: "bottom-end" | "bottom-start" | "top-end" | "top-start"; offset?: { x?: number; y?: number } };
  theme?: { accent?: string; onAccent?: string; surface?: string; text?: string; muted?: string; soft?: string; radius?: string; font?: string; mode?: "light" | "dark" };
  voice?: { default?: "on" | "off"; rate?: number; names?: Record<string, string> };
  autoPlay?: boolean;
  /** Tour id to open once, on a person's first visit. */
  autoStart?: string;
  /** Own words for the buttons. `steps` may hold plural forms: { one, two, few, many, other }. */
  strings?: Record<string, Record<string, string | Record<string, string>>>;
  onEvent?: (e: TourEvent) => void;
}

export interface SiteTourApi {
  init(config: TourConfig): SiteTourApi;
  start(id?: string, opt?: { step?: number; lang?: string; voice?: boolean; auto?: boolean }): boolean;
  menu(): void; next(): void; prev(): void; stop(): void; refresh(): void; destroy(): void;
  readonly state: any;
  readonly config: TourConfig | null;
}
declare global { interface Window { SiteTour: SiteTourApi } }
