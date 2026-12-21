import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { G } from "../components/Glyph";
import { get } from "../lib/api";
import type { GiftPick } from "../lib/promos";
import { useI18n } from "../lib/i18n";
import { useToast } from "../lib/toast";

/** What the client starts from when changing a request (/portal/order?edit=<requestId>). */
export interface EditDraft {
  /** request: still waiting, changed in place. order: already an invoice, the shop approves the change. */
  mode: "request" | "order";
  number: number;
  orderNumber: number | null;
  fulfilment: "pickup" | "delivery";
  paymentChoice: "on_account" | "on_delivery";
  note: string;
  lines: { productId: string; qty: number; optionIds: string[] }[];
  /** Gift picks the request/invoice already has, to start the change from. */
  gifts?: GiftPick[];
}

/** Loads the cart to change once per request; sends the client back to the order if it can't be changed. */
export function useEditDraft() {
  const [params] = useSearchParams();
  const editId = params.get("edit");
  const { err } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<EditDraft | null>(null);
  useEffect(() => {
    setDraft(null);
    if (!editId) return;
    let live = true;
    get<EditDraft>(`/portal/order-requests/${editId}/edit-draft`)
      .then((d) => live && setDraft(d))
      .catch((e) => {
        if (!live) return;
        toast(err(e), "error");
        navigate(`/portal/orders/${editId}`, { replace: true });
      });
    return () => {
      live = false;
    };
  }, [editId, err, toast, navigate]);
  return { editId, draft };
}

export function useEditTitle(draft: EditDraft | null) {
  const { tr } = useI18n();
  if (!draft) return null;
  return draft.mode === "order" && draft.orderNumber ? tr(`تعديل الفاتورة #${draft.orderNumber}`, `Change invoice #${draft.orderNumber}`) : tr(`تعديل الطلب #${draft.number}`, `Edit order #${draft.number}`);
}

/** Says what happens to the change before the client starts. */
export function EditBanner({ draft }: { draft: EditDraft }) {
  const { tr } = useI18n();
  return (
    <p className="mb-3 rounded-2xl border border-brand/40 bg-brand/10 p-3 text-sm">
      <G n="pencil" className="text-brand" />{" "}
      {draft.mode === "order"
        ? tr("غيّر يلي بدك ياه وابعت. المحل لازم يوافق على التعديل، ولحتى يوافق بتضل فاتورتك متل ما هي.", "Change what you need and send it. The shop approves the change first; until then your invoice stays as it is.")
        : tr("غيّر يلي بدك ياه وابعت. الطلب بيرجع للمحل ليوافق عليه من جديد.", "Change what you need and send it. The order goes back to the shop to approve again.")}
    </p>
  );
}
