import type { ReactNode } from "react";
import { Modal } from "../../components/ui";
import type { Currency } from "../../lib/format";
import { G } from "../../components/Glyph";

/** An order as the list/detail endpoints return it. */
export interface OrderRow {
  id: string;
  number: number;
  businessDate: string;
  createdAt?: string;
  clientId: string | null;
  type: "normal" | "trial" | "staff" | "internal";
  employeeId: string | null;
  fulfilment: "pickup" | "delivery";
  assignedTo: string | null;
  status: "confirmed" | "delivered" | "cancelled";
  paymentStatus: "paid" | "partial" | "credit" | "free" | "salary";
  methodId: string | null;
  currency: Currency;
  fxRate: number;
  subtotal: number;
  discount: number;
  discountReason: string;
  /** Part of discount given on single items. */
  lineDiscount?: number;
  taxTotal: number;
  deliveryFee: number;
  total: number;
  totalUsd: number;
  costUsd: number;
  itemsCount: number;
  freeItems: number;
  loyaltyFree: number;
  subFree: number;
  note: string;
  cancelledAt: string | null;
  cancelReason?: string;
  paidAmount?: number;
  consignmentId?: string | null;
  source?: "staff" | "portal";
  clientName: string | null;
  method: { nameAr: string; nameEn: string } | null;
  userName: string | null;
  assignedName: string | null;
}
export interface LineOption {
  id: string;
  nameAr: string;
  nameEn: string;
  priceDelta: number;
}
export interface OrderLine {
  id: string;
  productId: string;
  nameAr: string;
  nameEn: string;
  qty: number;
  freeQty: number;
  unitPrice: number;
  lineTotal: number;
  discount?: number;
  discountRule?: string;
  unitCostUsd: number;
  options: LineOption[];
}
export interface AppliedTax {
  id: string;
  nameAr: string;
  nameEn: string;
  kind: string;
  value: number;
  amount: number;
}
/** An automatic offer the order got (names as they were then). */
export interface OrderPromotion {
  ruleId: string;
  kind: "per_piece" | "order_off" | "gift";
  nameAr: string;
  nameEn: string;
  /** Money off, in the order currency (0 for gifts). */
  amount: number;
  giftQty: number;
  giftValue: number;
}
export interface OrderDetail extends OrderRow {
  canCancel: boolean;
  lines: OrderLine[];
  payments: { id: string; amount: number; currency: Currency; amountUsd: number; methodId: string; boxId: string }[];
  taxes: AppliedTax[];
  promotions?: OrderPromotion[];
}

/**
 * The order discount split for totals blocks: the gift pieces' value (gift lines are on the order at their price
 * and taken off again in `discount`) and the rest of the order-wide discount (not items, not gifts).
 */
export function splitDiscount(o: { discount: number; lineDiscount?: number; lines: { discountRule?: string | null; lineTotal: number }[] }) {
  const gifts = o.lines.filter((l) => !!l.discountRule?.startsWith("gift:")).reduce((s, l) => s + l.lineTotal, 0);
  const items = o.lineDiscount ?? 0;
  const rest = Math.max(0, o.discount - items - gifts);
  return { gifts, items, rest };
}

/** The discount reason without the parts that get their own line (item discounts, gifts). */
export const otherReasons = (reason: string) =>
  reason
    .split(",")
    .filter((x) => x && x !== "items" && x !== "offer:gift")
    .join(",");

type Tr = (ar: string, en: string) => string;

/** "tier:10%,subscription:5%" → "Favourite client 10% · Subscription 5%" */
/** Marks an order a client sent from the portal. */
export const PortalBadge = ({ label }: { label: string }) => <span className="ms-1.5 inline-block rounded-full bg-brand/15 px-2 py-0.5 align-middle text-[11px] font-bold text-brand no-underline"><G n="mobile" /> {label}</span>;

export function discountWords(reason: string, tr: Tr) {
  if (!reason) return "";
  const names: Record<string, [string, string]> = {
    tier: ["خصم زبون مميّز", "Client tier discount"],
    subscription: ["خصم الاشتراك", "Subscription discount"],
    staff: ["خصم موظف", "Staff discount"],
    trial: ["تجربة مجانية", "Free trial"],
    internal: ["استهلاك داخلي", "Internal use"],
    manual: ["خصم يدوي", "Manual discount"],
    drop_cut: ["حصة المكان", "Place's share"],
    loyalty: ["قطع مجانية (ولاء)", "Free items (loyalty)"],
    sub_free: ["قطع ضمن الاشتراك", "Included in subscription"],
    volume: ["حسم الكميات", "Bulk discount"],
    items: ["خصم على الأصناف", "Item discounts"],
  };
  return reason
    .split(",")
    .filter(Boolean)
    .map((part) => {
      const [k, v] = part.split(":");
      // "subscription:2" / "loyalty:1" = free items; "subscription:5%" or "manual:5 USD" = a discount
      if (v && /^\d+$/.test(v)) {
        if (k === "subscription") return `${tr("ضمن الاشتراك", "Included in subscription")} ×${v}`;
        if (k === "loyalty") return `${tr("مجاني (ولاء)", "Free (loyalty)")} ×${v}`;
      }
      if (k === "volume" && v) return `${tr("حسم الكميات", "Bulk discount")} (${v.replace("+", "")}+ ${tr("قطعة", "pcs")})`;
      if (k === "offer") {
        if (v === "gift") return tr("هدية (عرض تلقائي)", "Gift (automatic offer)");
        if (v === "order_off") return tr("حسم العرض", "Offer discount");
        if (v === "per_piece") return tr("حسم الكميات", "Bulk discount");
        return tr("عرض تلقائي", "Automatic offer");
      }
      const n = names[k ?? ""];
      return n ? `${tr(n[0], n[1])}${v ? ` ${v}` : ""}` : part;
    })
    .join(" · ");
}

/** "pct:10" → "10%", "off:2000" → "−2,000 each", "price:15000" → "at 15,000 each". */
export function lineRuleWords(rule: string | undefined, fmt: (n: number) => string, tr: Tr) {
  if (!rule) return "";
  const [kind, raw] = rule.split(":");
  if (kind === "gift") return tr("هدية", "Gift");
  const v = Number(raw);
  if (!Number.isFinite(v)) return "";
  if (kind === "pct") return v >= 100 ? tr("هدية", "Gift") : `${v}%`;
  if (kind === "off") return `−${fmt(v)} ${tr("عالقطعة", "each")}`;
  if (kind === "price") return `${tr("بسعر", "at")} ${fmt(v)}`;
  return "";
}

export function payStatusLabel(s: OrderRow["paymentStatus"], tr: Tr) {
  return { paid: tr("مدفوع", "Paid"), partial: tr("مدفوع جزئياً", "Part paid"), credit: tr("على الحساب", "On account"), free: tr("مجاني", "Free"), salary: tr("من الراتب", "From salary") }[s];
}
export function statusLabel(s: OrderRow["status"], tr: Tr) {
  return { confirmed: tr("مؤكد", "Confirmed"), delivered: tr("تم التسليم", "Delivered"), cancelled: tr("ملغى", "Cancelled") }[s];
}
export function typeLabel(t: OrderRow["type"], tr: Tr) {
  return { normal: "", trial: tr("تجربة مجانية", "Free trial"), staff: tr("موظف", "Staff"), internal: tr("تذوّق / داخلي", "Tasting / internal") }[t];
}
export const timeOf = (iso: string | undefined, lang: "ar" | "en") =>
  iso ? new Date(iso).toLocaleTimeString(lang === "ar" ? "ar-SY-u-nu-latn" : "en-GB", { hour: "2-digit", minute: "2-digit" }) : "";

/** Confirm dialog with our own button words (ui.ConfirmDialog always says "Delete"). */
export function Confirm({ title, body, yes, no, onYes, onClose, danger }: { title: string; body?: ReactNode; yes: string; no: string; onYes: () => void; onClose: () => void; danger?: boolean }) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {no}
          </button>
          <button className={`btn btn-primary ${danger ? "!border-bad !bg-bad !text-white" : ""}`} onClick={onYes}>
            {yes}
          </button>
        </>
      }
    >
      {body ?? <span />}
    </Modal>
  );
}
