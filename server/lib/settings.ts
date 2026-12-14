import { eq } from "drizzle-orm";
import { db, type Tx } from "../db/client.js";
import { settings } from "../db/schema.js";
import { nowIso } from "./util.js";

export type Currency = "USD" | "SYP";

export interface BusinessInfo {
  nameAr: string;
  nameEn: string;
  phone: string;
  address: string;
  /** data: URL of the logo, or empty */
  logo: string;
}

export interface FxConfig {
  apiUrl: string;
  apiKey: string;
  /** Dot path to the USD→SYP number in the API's JSON, e.g. "rate" or "data.usd.sell" */
  jsonPath: string;
}

export interface LoyaltySettings {
  enabled: boolean;
  /** Buy this many items in a calendar month… */
  buyQty: number;
  /** …and get this many free. */
  freeQty: number;
}
export interface OrderSettings {
  defaultDeliveryFee: number;
  /** When false, only the single best automatic discount applies. */
  allowStacking: boolean;
  /** Days new clients get to pay (0 = pay on the spot). */
  defaultPaymentTermsDays: number;
  /** Returned goods: what the screen suggests (staff can still change each line). */
  defaultReturnAction: "restock" | "waste";
}
export interface CostingSettings {
  /** Margin the owner aims for; products under it are flagged and a price is suggested. */
  targetMarginPct: number;
  /** Ingredient cost moves bigger than this (%) are recorded as price changes and shown. */
  priceAlertPct: number;
}
export interface PrintSettings {
  receiptWidthMm: 58 | 80;
  labelWidthMm: number;
  labelHeightMm: number;
  receiptFooterAr: string;
  receiptFooterEn: string;
  /** Default size for sales invoices; the print screen lets you switch. */
  invoiceSize: "thermal" | "a4";
  /** Shift the whole label (mm): + moves right / down, − left / up. For printers that land a little off. */
  labelOffsetXMm: number;
  labelOffsetYMm: number;
  /** Empty space inside the label edge (mm). */
  labelPaddingMm: number;
  /** Empty space on each side of a thermal receipt (mm). */
  receiptSideMm: number;
  /** Shift the whole receipt (mm): + right, − left. For a 3-inch head printing on 58 mm paper. */
  receiptOffsetXMm: number;
  /** WhatsApp number printed (with a QR code to chat) at the bottom of receipts; empty = the shop phone. */
  receiptWhatsapp: string;
  /** One extra line under the shop name, e.g. "@jjsdeli · Instagram". */
  receiptSocial: string;
  /** Print the WhatsApp QR code on receipts. */
  receiptQr: boolean;
  /** Print a "digital receipt" QR code that opens this receipt online. */
  receiptLinkQr: boolean;
  /** Address phones use to open receipt links (e.g. https://jjs.example.com); empty = the address this system is opened at. */
  receiptLinkBase: string;
}
/** Which roll is in the shared label/receipt printer, so every PC can say "swap the roll first". */
export interface PrinterRoll {
  roll: "label" | "receipt";
  changedAt: string | null;
  changedBy: string | null;
}
export interface NetworkSettings {
  /** Let phones on the same Wi-Fi open the system (needs a restart). */
  lanAccess: boolean;
}
/** The public menu page (/menu): a small landing page anyone can open. */
export interface PublicMenuSettings {
  enabled: boolean;
  showPrices: boolean;
  /** WhatsApp number orders go to, international digits (963…). */
  whatsapp: string;
  heroTitleAr: string;
  heroTitleEn: string;
  heroSubtitleAr: string;
  heroSubtitleEn: string;
  aboutAr: string;
  aboutEn: string;
  hoursAr: string;
  hoursEn: string;
  instagram: string;
  facebook: string;
  mapUrl: string;
}
export interface SyncSettings {
  enabled: boolean;
  supabaseUrl: string;
  serviceKey: string;
}
export interface SyncStatus {
  lastRunAt: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  pushed: number;
}

export interface SettingsShape {
  business: BusinessInfo;
  "currency.default": Currency;
  /** Show no dollar anywhere: every USD amount appears in Syrian pounds at today's rate. */
  "currency.hideUsd": boolean;
  "fx.config": FxConfig;
  /** Manual USD→SYP rate that overrides the API until cleared */
  "fx.manualRate": number | null;
  "fx.lastCheckedAt": string | null;
  "fx.lastError": string | null;
  loyalty: LoyaltySettings;
  orders: OrderSettings;
  costing: CostingSettings;
  printing: PrintSettings;
  "printing.roll": PrinterRoll;
  /** Bumped when new default lists are added for existing installs. */
  "seed.version": number;
  network: NetworkSettings;
  publicMenu: PublicMenuSettings;
  sync: SyncSettings;
  "sync.status": SyncStatus;
  /** Users whose password someone else chose (server variables, the admin): they are asked to pick their own. */
  "auth.tempPasswords": string[];
  /** Web Push keys, made once on first use. The private half never leaves this server (not synced). */
  "push.vapid": { publicKey: string; privateKey: string } | null;
}

/** The Syrian exchange-rates API. Its key is never in the code: Settings → Currency, or the JJS_FX_API_KEY environment variable. */
export const SYRIAN_RATES_URL = "https://aumzkcizwfnvnncggfpq.supabase.co/functions/v1/exchange-rates?currency=USD";

export const SETTING_DEFAULTS: SettingsShape = {
  business: { nameAr: "JJ's deli shop", nameEn: "JJ's deli shop", phone: "", address: "", logo: "" },
  "currency.default": "USD",
  "currency.hideUsd": true,
  "fx.config": { apiUrl: SYRIAN_RATES_URL, apiKey: "", jsonPath: "rates.sell" },
  "fx.manualRate": null,
  "fx.lastCheckedAt": null,
  "fx.lastError": null,
  loyalty: { enabled: true, buyQty: 100, freeQty: 5 },
  orders: { defaultDeliveryFee: 0, allowStacking: false, defaultPaymentTermsDays: 7, defaultReturnAction: "waste" },
  costing: { targetMarginPct: 40, priceAlertPct: 5 },
  printing: { receiptWidthMm: 80, labelWidthMm: 50, labelHeightMm: 30, receiptFooterAr: "شكراً لكم", receiptFooterEn: "Thank you", invoiceSize: "thermal", labelOffsetXMm: 0, labelOffsetYMm: 0, labelPaddingMm: 1.2, receiptSideMm: 4, receiptOffsetXMm: 0, receiptWhatsapp: "", receiptSocial: "", receiptQr: true, receiptLinkQr: true, receiptLinkBase: "" },
  "printing.roll": { roll: "label", changedAt: null, changedBy: null },
  "seed.version": 1,
  network: { lanAccess: false },
  publicMenu: {
    enabled: false,
    showPrices: true,
    whatsapp: "",
    heroTitleAr: "ساندويشات طازة كل يوم",
    heroTitleEn: "Fresh sandwiches, made every morning",
    heroSubtitleAr: "اختار اللي بدك ياه وابعتلنا الطلب على واتساب.",
    heroSubtitleEn: "Pick what you like and send us the order on WhatsApp.",
    aboutAr: "",
    aboutEn: "",
    hoursAr: "",
    hoursEn: "",
    instagram: "",
    facebook: "",
    mapUrl: "",
  },
  sync: { enabled: false, supabaseUrl: "", serviceKey: "" },
  "sync.status": { lastRunAt: null, lastOkAt: null, lastError: null, pushed: 0 },
  "auth.tempPasswords": [],
  "push.vapid": null,
};

export function getSetting<K extends keyof SettingsShape>(key: K): SettingsShape[K] {
  const row = db.select().from(settings).where(eq(settings.key, key)).get();
  if (!row) return SETTING_DEFAULTS[key];
  try {
    const v = JSON.parse(row.value) as SettingsShape[K];
    const d = SETTING_DEFAULTS[key];
    // older installs: fill in fields added later
    if (d && typeof d === "object" && !Array.isArray(d) && v && typeof v === "object") return { ...d, ...v };
    return v;
  } catch {
    return SETTING_DEFAULTS[key];
  }
}

export function setSetting<K extends keyof SettingsShape>(key: K, value: SettingsShape[K], tx: Tx | typeof db = db) {
  const json = JSON.stringify(value);
  tx.insert(settings)
    .values({ key, value: json, updatedAt: nowIso() })
    .onConflictDoUpdate({ target: settings.key, set: { value: json, updatedAt: nowIso(), syncedAt: null } })
    .run();
}
