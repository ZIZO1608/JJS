import { useState } from "react";
import { ConfirmDialog, Empty, Field, Modal, PageHeader, Select, Spinner, StatusDot, TextInput } from "../../components/ui";
import { ApiError, del, post, put } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { money, showsUsd, type Currency } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { useToast } from "../../lib/toast";
import { useData } from "../../lib/useData";

export interface DiscountRule {
  id: string;
  nameAr: string;
  nameEn: string;
  minQty: number;
  amountPerPiece: number;
  currency: Currency;
  appliesTo: "all" | "portal" | "staff";
  active: boolean;
}

const WHERE: Record<DiscountRule["appliesTo"], { ar: string; en: string }> = {
  all: { ar: "البورتال والمحل", en: "Portal and shop" },
  portal: { ar: "بورتال الزبائن بس", en: "Client portal only" },
  staff: { ar: "طلبات المحل بس", en: "Shop orders only" },
};

function RuleDialog({ rule, onClose, onSaved }: { rule: DiscountRule | null; onClose: () => void; onSaved: () => void }) {
  const { tr, lang, err, fieldErrors } = useI18n();
  const toast = useToast();
  const [f, setF] = useState({
    nameAr: rule?.nameAr ?? "",
    nameEn: rule?.nameEn ?? "",
    minQty: String(rule?.minQty ?? "20"),
    amountPerPiece: String(rule?.amountPerPiece ?? ""),
    currency: rule?.currency ?? ("SYP" as Currency),
    appliesTo: rule?.appliesTo ?? ("all" as DiscountRule["appliesTo"]),
    active: rule?.active ?? true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const min = Number(f.minQty);
  const per = Number(f.amountPerPiece);
  const valid = f.nameAr.trim() && Number.isInteger(min) && min >= 2 && per > 0;
  const save = async () => {
    setErrors({});
    setBusy(true);
    try {
      const body = { ...f, nameEn: f.nameEn.trim() || f.nameAr.trim(), minQty: min, amountPerPiece: per };
      if (rule) await put(`/clients/discount-rules/${rule.id}`, body);
      else await post("/clients/discount-rules", body);
      toast(tr("انحفظ ✓", "Saved ✓"));
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.issues) setErrors(fieldErrors(e));
      else toast(err(e), "error");
      setBusy(false);
    }
  };
  return (
    <Modal
      title={rule ? tr("تعديل الحسم", "Edit discount") : tr("حسم تلقائي جديد", "New automatic discount")}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {tr("إلغاء", "Cancel")}
          </button>
          <button className="btn btn-primary" onClick={() => void save()} disabled={!valid || busy}>
            {tr("حفظ", "Save")}
          </button>
        </>
      }
    >
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr("إذا الطلب كلو فيه (قطعة أو أكتر)", "When the whole order has (pieces or more)")} htmlFor="dr-min" error={errors.minQty}>
            <TextInput id="dr-min" inputMode="numeric" dir="ltr" className="num" value={f.minQty} onChange={(e) => setF({ ...f, minQty: e.target.value.replace(/\D/g, "") })} />
          </Field>
          <Field label={tr("الحسم على كل قطعة", "Off every piece")} htmlFor="dr-amt" error={errors.amountPerPiece}>
            <div className="flex gap-2">
              <TextInput id="dr-amt" inputMode="decimal" dir="ltr" className="num" value={f.amountPerPiece} onChange={(e) => setF({ ...f, amountPerPiece: e.target.value.replace(/[^\d.]/g, "") })} />
              <Select aria-label={tr("العملة", "Currency")} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value as Currency })} className="!w-28">
                <option value="SYP">{tr("ل.س", "SYP")}</option>
                {(showsUsd() || f.currency === "USD") && <option value="USD">$</option>}
              </Select>
            </div>
          </Field>
        </div>
        {valid && (
          <p className="rounded-xl bg-good/10 p-3 text-sm font-semibold text-good">
            {tr(
              `مثال: طلب فيه ${min} قطعة بياخد ${money(per, f.currency, lang)} حسم على كل قطعة = ${money(per * min, f.currency, lang)} حسم.`,
              `Example: an order of ${min} pieces gets ${money(per, f.currency, lang)} off each = ${money(per * min, f.currency, lang)} off.`,
            )}
          </p>
        )}
        <Field label={tr("اسم الحسم (بيشوفو الزبون)", "Name (the client sees it)")} htmlFor="dr-ar" error={errors.nameAr} hint={tr("مثلاً: حسم الكميات 20+", "e.g. Bulk deal 20+")}>
          <TextInput id="dr-ar" dir="rtl" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} />
        </Field>
        <Field label={tr("الاسم بالإنكليزي (اختياري)", "English name (optional)")} htmlFor="dr-en" error={errors.nameEn}>
          <TextInput id="dr-en" dir="ltr" value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} />
        </Field>
        <Field label={tr("وين بيشتغل", "Where it applies")} htmlFor="dr-where">
          <Select id="dr-where" value={f.appliesTo} onChange={(e) => setF({ ...f, appliesTo: e.target.value as DiscountRule["appliesTo"] })}>
            {(Object.keys(WHERE) as DiscountRule["appliesTo"][]).map((k) => (
              <option key={k} value={k}>
                {tr(WHERE[k].ar, WHERE[k].en)}
              </option>
            ))}
          </Select>
        </Field>
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4 accent-ink" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
          {tr("شغّال", "Active")}
        </label>
      </div>
    </Modal>
  );
}

/** Settings for "order 20 or more, get 1,000 off every piece". The portal also uses them to nudge: "add 2 more". */
export function DiscountsPage() {
  const { tr, pick, lang, err } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const rules = useData<{ rows: DiscountRule[] }>("/clients/discount-rules");
  const [editing, setEditing] = useState<DiscountRule | "new" | null>(null);
  const [toDelete, setToDelete] = useState<DiscountRule | null>(null);
  const rows = rules.data?.rows;
  return (
    <>
      <PageHeader
        title={tr("الحسومات التلقائية", "Automatic discounts")}
        subtitle={tr(
          "حسم بينزل لحالو حسب عدد القطع بالطلب كلو (كل الأصناف مع بعض). بينضاف فوق أي حسم تاني، والبورتال بيقترح عالزبون يزيد ليوصل للحسم.",
          "A discount that applies by itself from the number of pieces in the whole order (all products together). It comes on top of any other discount, and the portal suggests adding pieces to reach it.",
        )}
        actions={
          can("clients", "create") && (
            <button className="btn btn-primary" onClick={() => setEditing("new")}>
              + {tr("حسم جديد", "New discount")}
            </button>
          )
        }
      />
      {!rows ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Empty text={tr("ما في حسومات تلقائية لسا. اعمل أول واحد: مثلاً 20 قطعة وفوق ← 1,000 ل.س حسم عالقطعة.", "No automatic discounts yet. Add one: e.g. 20 pieces or more → 1,000 SYP off each.")} />
      ) : (
        <div className="card max-w-4xl p-0">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th className="th">{tr("الحسم", "Discount")}</th>
                <th className="th">{tr("من", "From")}</th>
                <th className="th">{tr("على كل قطعة", "Off each piece")}</th>
                <th className="th">{tr("وين", "Where")}</th>
                <th className="th" />
                <th className="th" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="td font-semibold">{pick(r)}</td>
                  <td className="td num">
                    {r.minQty}+ {tr("قطعة", "pcs")}
                  </td>
                  <td className="td num ltr">− {money(r.amountPerPiece, r.currency, lang)}</td>
                  <td className="td">{tr(WHERE[r.appliesTo].ar, WHERE[r.appliesTo].en)}</td>
                  <td className="td">
                    <span className="chip">
                      <StatusDot tone={r.active ? "good" : "mute"} />
                      {r.active ? tr("شغّال", "Active") : tr("موقّف", "Off")}
                    </span>
                  </td>
                  <td className="td whitespace-nowrap text-end">
                    {can("clients", "edit") && (
                      <button className="btn btn-ghost px-2 py-1 text-sm" onClick={() => setEditing(r)}>
                        {tr("تعديل", "Edit")}
                      </button>
                    )}
                    {can("clients", "delete") && (
                      <button className="btn btn-ghost btn-danger px-2 py-1 text-sm" onClick={() => setToDelete(r)}>
                        {tr("حذف", "Delete")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <RuleDialog
          rule={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void rules.reload();
          }}
        />
      )}
      {toDelete && (
        <ConfirmDialog
          text={tr(`نحذف «${pick(toDelete)}»؟`, `Delete “${pick(toDelete)}”?`)}
          onClose={() => setToDelete(null)}
          onConfirm={async () => {
            try {
              await del(`/clients/discount-rules/${toDelete.id}`);
              setToDelete(null);
              toast(tr("انحذف", "Deleted"));
              void rules.reload();
            } catch (e) {
              toast(err(e), "error");
            }
          }}
        />
      )}
    </>
  );
}
