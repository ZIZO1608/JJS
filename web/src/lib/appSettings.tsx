import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { get } from "./api";
import { setMoneyDisplay, type Currency, type MoneyDisplay } from "./format";

export interface AppSettings {
  /** Dollar hidden? and today's rate, applied to every amount on screen. */
  display?: MoneyDisplay;
  defaultCurrency: Currency;
  loyalty: { enabled: boolean; buyQty: number; freeQty: number };
  orders: { defaultDeliveryFee: number; allowStacking: boolean; defaultPaymentTermsDays: number; defaultReturnAction: "restock" | "waste" };
  costing?: { targetMarginPct: number; priceAlertPct: number };
  printing: { receiptWidthMm: 58 | 80; labelWidthMm: number; labelHeightMm: number; receiptFooterAr: string; receiptFooterEn: string;
    invoiceSize: "thermal" | "a4";
    labelOffsetXMm: number;
    labelOffsetYMm: number;
    labelPaddingMm: number;
    receiptSideMm: number;
    receiptOffsetXMm: number;
    receiptWhatsapp: string;
    receiptSocial: string;
    receiptQr: boolean;
    receiptLinkQr?: boolean;
    receiptLinkBase?: string;
  };
  business: { nameAr: string; nameEn: string; phone?: string; address?: string; logo?: string };
}

const Ctx = createContext<{ s: AppSettings | null; reload: () => Promise<void> }>({ s: null, reload: async () => undefined });

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  const [s, setS] = useState<AppSettings | null>(null);
  const [ready, setReady] = useState(false);
  const reload = useCallback(async () => {
    try {
      const next = await get<AppSettings>("/system/app-settings");
      setMoneyDisplay(next.display);
      setS(next);
    } catch {
      /* not logged in yet */
    } finally {
      setReady(true);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  // Screens wait for the rate, so the first amounts already show in the right currency.
  return <Ctx.Provider value={{ s, reload }}>{ready ? children : null}</Ctx.Provider>;
}
/** Default currency, loyalty rule, printing sizes… (loaded once after login). */
export const useAppSettings = () => useContext(Ctx);
