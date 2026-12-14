import { useState } from "react";
import { DataTable } from "../../components/DataTable";
import { Empty, Field, PageHeader, Select, Spinner } from "../../components/ui";
import { post, put } from "../../lib/api";
import { useAppSettings } from "../../lib/appSettings";
import { useAuth } from "../../lib/auth";
import { num, qty as fmtQty, showsUsd, startCurrency, usd, type Currency } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { useData } from "../../lib/useData";
import type { StockItem } from "../../lib/types";
import { ActionDialog, Check, CostInput, CurrencySelect, DeleteConfirm, MATERIAL_UNITS, NameFields, NumInput, RowActions, unitCostFrom, unitOf, useSaver, type CostMode } from "../kit";

/**
 * Materials (المواد): the ingredients and packaging the kitchen buys. A plain list with the quantity on hand,
 * add / edit, and Receive (quantity in + its cost). There are no places, batches or expiry dates any more:
 * received stock goes to the default place the server picks.
 */

type Material = StockItem;

const KIND_LABEL: Record<"ingredient" | "packaging", { ar: string; en: string }> = {
  ingredient: { ar: "مكوّن", en: "Ingredient" },
  packaging: { ar: "تغليف", en: "Packaging" },
};

/** "12 قطعة", "0.8 كيلو" */
function Q({ v, unit }: { v: number; unit: string }) {
  const { lang } = useI18n();
  return (
    <span className="whitespace-nowrap">
      <span className="num ltr">{fmtQty(v)}</span> <span className="text-xs text-muted">{unitOf(unit, lang)}</span>
    </span>
  );
}

/** Money typed in dollars or Syrian pounds, turned into USD (what the server keeps) at today's rate. */
function useToUsd() {
  const fx = useData<{ rate: number | null }>("/fx/current");
  const rate = fx.data?.rate ?? null;
  return { rate, toUsd: (v: number, c: Currency) => (c === "USD" ? v : rate ? v / rate : NaN) };
}

/** The cost fields shared by "new material" and "receive": currency + total-or-per-unit toggle. */
function CostFields({ idp, qty, unit, cost, setCost }: { idp: string; qty: number; unit: string; cost: { mode: CostMode; value: string; currency: Currency }; setCost: (c: { mode: CostMode; value: string; currency: Currency }) => void }) {
  const { tr } = useI18n();
  const { rate } = useToUsd();
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
      <Field label={tr("العملة", "Currency")} htmlFor={`${idp}-cur`} error={cost.currency === "SYP" && !rate ? (showsUsd() ? tr("ما في سعر صرف: حطّه من الإعدادات أو اكتب بالدولار", "No exchange rate: set it in Settings or type in dollars") : tr("ما في سعر صرف: حطّه من الإعدادات", "No exchange rate: set it in Settings")) : undefined}>
        <CurrencySelect id={`${idp}-cur`} value={cost.currency} onChange={(c) => setCost({ ...cost, currency: c })} />
      </Field>
      <Field label={tr("السعر", "Price")} htmlFor={`${idp}-cost`}>
        <CostInput id={`${idp}-cost`} mode={cost.mode} value={cost.value} qty={qty} unit={unit} currency={cost.currency} onChange={(mode, value) => setCost({ ...cost, mode, value })} />
      </Field>
    </div>
  );
}

function MaterialDialog({ item, onClose, onSaved }: { item: Material | null; onClose: () => void; onSaved: () => void }) {
  const { tr, pick, lang, t } = useI18n();
  const { can } = useAuth();
  const { s } = useAppSettings();
  const seeCost = can("costing", "see_cost");
  const { errors, busy, run } = useSaver();
  const { toUsd } = useToUsd();
  const [f, setF] = useState({
    kind: (item?.kind === "packaging" ? "packaging" : "ingredient") as "ingredient" | "packaging",
    nameAr: item?.nameAr ?? "",
    nameEn: item?.nameEn ?? "",
    unitCode: (item?.unitCode ?? "kg") as string,
    supplierId: item?.supplierId ?? "",
    active: item?.active ?? true,
    avgCostUsd: String(item?.avgCostUsd ?? 0),
    qty: "",
  });
  const [cost, setCost] = useState({ mode: "total" as CostMode, value: "", currency: startCurrency(s?.defaultCurrency ?? "SYP") });
  const suppliers = useData<{ rows: { id: string; name: string; active: boolean }[] }>(can("purchasing", "view") ? "/purchases/suppliers" : null);
  // an older material may still be in g, L, pack…: keep showing it so saving does not change it by surprise
  const units: string[] = (MATERIAL_UNITS as readonly string[]).includes(f.unitCode) ? [...MATERIAL_UNITS] : [...MATERIAL_UNITS, f.unitCode];
  const q = num(f.qty) > 0 ? num(f.qty) : 0;
  const unitUsd = item ? num(f.avgCostUsd) : toUsd(unitCostFrom(cost.mode, cost.value, q), cost.currency);
  const costMissing = !item && seeCost && cost.value !== "" && Number.isNaN(unitUsd);

  const save = async () => {
    const body = {
      kind: f.kind,
      nameAr: f.nameAr,
      nameEn: f.nameEn,
      unitCode: f.unitCode,
      minLevel: item?.minLevel ?? 0,
      packUnit: item?.packUnit ?? "",
      packSize: item?.packSize ?? 0,
      supplierId: f.supplierId || null,
      avgCostUsd: item ? (Number.isNaN(unitUsd) ? item.avgCostUsd : unitUsd) : seeCost && unitUsd > 0 ? unitUsd : 0,
      active: f.active,
    };
    const ok = await run(async () => {
      if (item) {
        await put(`/stock/items/${item.id}`, body);
        return;
      }
      const r = await post<{ row: Material }>("/stock/items", body);
      if (q > 0) await post("/stock/receive", { itemId: r.row.id, qty: q, unitCostUsd: seeCost && unitUsd > 0 ? unitUsd : undefined });
    });
    if (ok) onSaved();
  };

  return (
    <ActionDialog title={item ? tr(`تعديل: ${pick(item)}`, `Edit: ${pick(item)}`) : tr("مادة جديدة", "New material")} onClose={onClose} onSave={save} busy={busy} disabled={!f.nameAr || !f.nameEn || costMissing}>
      <div className="grid grid-cols-2 gap-3">
        <Field label={tr("النوع", "Kind")} htmlFor="m-kind">
          <Select id="m-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as typeof f.kind })}>
            <option value="ingredient">{pick(KIND_LABEL.ingredient)}</option>
            <option value="packaging">{pick(KIND_LABEL.packaging)}</option>
          </Select>
        </Field>
        <Field label={tr("الوحدة", "Unit")} htmlFor="m-unit">
          <Select id="m-unit" value={f.unitCode} onChange={(e) => setF({ ...f, unitCode: e.target.value })}>
            {units.map((u) => (
              <option key={u} value={u}>
                {unitOf(u, lang)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <NameFields f={f} set={setF} errors={errors} idp="m" />
      {suppliers.data && (
        <Field label={tr("المورّد الأساسي (اختياري)", "Main supplier (optional)")} htmlFor="m-sup">
          <Select id="m-sup" value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value })}>
            <option value="">—</option>
            {suppliers.data.rows
              .filter((x) => x.active || x.id === f.supplierId)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
          </Select>
        </Field>
      )}
      {!item && (
        <section className="grid gap-3 rounded-xl border border-line p-3">
          <Field label={`${tr("الكمية الموجودة هلّق (اختياري)", "Quantity on hand now (optional)")} (${unitOf(f.unitCode, lang)})`} htmlFor="m-qty">
            <NumInput id="m-qty" value={f.qty} onChange={(v) => setF({ ...f, qty: v })} placeholder="0" />
          </Field>
          {seeCost && <CostFields idp="m" qty={q} unit={f.unitCode} cost={cost} setCost={setCost} />}
        </section>
      )}
      {item && seeCost && (
        <Field label={tr(`الكلفة للوحدة $ (لكل ${unitOf(f.unitCode, lang)})`, `Cost per unit $ (per ${unitOf(f.unitCode, lang)})`)} htmlFor="m-avg" hint={tr("بتتحدث لحالها مع الاستلام والمشتريات", "Updates itself with receiving and purchases")}>
          <NumInput id="m-avg" value={f.avgCostUsd} onChange={(v) => setF({ ...f, avgCostUsd: v })} />
        </Field>
      )}
      {item && (
        <Check checked={f.active} onChange={(v) => setF({ ...f, active: v })}>
          {t("common.active")}
        </Check>
      )}
    </ActionDialog>
  );
}

/** Stock comes in without a purchase invoice: quantity + its cost (total or per unit). */
function ReceiveDialog({ item, onClose, onSaved }: { item: Material; onClose: () => void; onSaved: () => void }) {
  const { tr, pick, lang } = useI18n();
  const { can } = useAuth();
  const { s } = useAppSettings();
  const seeCost = can("costing", "see_cost");
  const { busy, run } = useSaver();
  const { toUsd } = useToUsd();
  const [qty, setQty] = useState("");
  const [cost, setCost] = useState({ mode: "total" as CostMode, value: "", currency: startCurrency(s?.defaultCurrency ?? "SYP") });
  const q = num(qty) > 0 ? num(qty) : 0;
  const unitUsd = toUsd(unitCostFrom(cost.mode, cost.value, q), cost.currency);
  const costBad = seeCost && cost.value !== "" && Number.isNaN(unitUsd);
  const save = async () => {
    // no price typed: the server keeps the material's current cost
    const body = { itemId: item.id, qty: q, unitCostUsd: seeCost && cost.value !== "" && unitUsd >= 0 ? unitUsd : undefined };
    if (await run(() => post("/stock/receive", body), tr("انضافت الكمية.", "Stock added."))) onSaved();
  };
  return (
    <ActionDialog title={`${tr("استلام", "Receive")}: ${pick(item)}`} onClose={onClose} onSave={save} busy={busy} disabled={!(q > 0) || costBad} saveLabel={tr("استلام", "Receive")}>
      <p className="text-sm text-muted">
        {tr("الموجود هلّق:", "On hand now:")} <Q v={item.qty} unit={item.unitCode} />
      </p>
      <Field label={`${tr("الكمية", "Quantity")} (${unitOf(item.unitCode, lang)})`} htmlFor="r-qty">
        <NumInput id="r-qty" value={qty} onChange={setQty} />
      </Field>
      {seeCost && <CostFields idp="r" qty={q} unit={item.unitCode} cost={cost} setCost={setCost} />}
      {seeCost && <p className="text-xs text-faint">{tr("إذا ما كتبت سعر، بتنحسب بالكلفة الحالية للمادة.", "Leave the price empty to use the material's current cost.")}</p>}
    </ActionDialog>
  );
}

export function MaterialsPage() {
  const { tr, pick, lang } = useI18n();
  const { can } = useAuth();
  const seeCost = can("costing", "see_cost");
  const items = useData<{ rows: Material[] }>("/stock/items");
  const [kind, setKind] = useState<"" | "ingredient" | "packaging">("");
  const [dlg, setDlg] = useState<{ t: "edit" | "receive"; item: Material } | "new" | null>(null);
  const [toDelete, setToDelete] = useState<Material | null>(null);
  const reload = () => void items.reload();
  const done = () => {
    setDlg(null);
    reload();
  };
  // finished products are sold from the menu, not kept here
  const all = (items.data?.rows ?? []).filter((i) => i.kind !== "product");
  const rows = all.filter((i) => !kind || i.kind === kind);
  const total = rows.reduce((s, i) => s + i.valueUsd, 0);
  return (
    <>
      <PageHeader title={tr("المواد", "Materials")} subtitle={tr("المكوّنات والتغليف: الكمية الموجودة، الكلفة، والاستلام.", "Ingredients and packaging: what is on hand, the cost, and receiving.")} />
      {!items.data ? (
        <Spinner />
      ) : all.length === 0 && !can("warehouse", "create") ? (
        <Empty text={tr("ما في مواد لسا.", "No materials yet.")} />
      ) : (
        <DataTable
          rows={rows}
          rowKey={(r) => r.id}
          searchText={(r) => `${r.nameAr} ${r.nameEn}`}
          pageSize={25}
          toolbar={
            <>
              <Select aria-label={tr("النوع", "Kind")} className="!w-auto" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="">{tr("كل المواد", "All materials")}</option>
                <option value="ingredient">{pick(KIND_LABEL.ingredient)}</option>
                <option value="packaging">{pick(KIND_LABEL.packaging)}</option>
              </Select>
              {can("warehouse", "create") && (
                <button className="btn btn-primary" onClick={() => setDlg("new")}>
                  {tr("+ مادة", "+ Material")}
                </button>
              )}
            </>
          }
          columns={[
            {
              key: "name",
              header: tr("المادة", "Material"),
              render: (i) => (
                <div className={i.active ? "" : "opacity-60"}>
                  <div className="font-semibold">{pick(i)}</div>
                  <div className="text-xs text-faint">
                    {i.kind === "packaging" ? pick(KIND_LABEL.packaging) : pick(KIND_LABEL.ingredient)} · {unitOf(i.unitCode, lang)}
                  </div>
                </div>
              ),
              sortValue: (i) => pick(i),
            },
            {
              key: "qty",
              header: tr("الموجود", "On hand"),
              align: "end",
              render: (i) => (
                <span className={i.qty < 0 ? "font-semibold text-bad" : ""}>
                  <Q v={i.qty} unit={i.unitCode} />
                </span>
              ),
              sortValue: (i) => i.qty,
            },
            ...(seeCost
              ? [
                  { key: "cost", header: tr("الكلفة للوحدة", "Cost per unit"), align: "end" as const, render: (i: Material) => <span className="num ltr">{usd(i.avgCostUsd)}</span>, sortValue: (i: Material) => i.avgCostUsd },
                  { key: "val", header: tr("القيمة", "Value"), align: "end" as const, render: (i: Material) => <span className="num ltr">{usd(i.valueUsd)}</span>, sortValue: (i: Material) => i.valueUsd },
                ]
              : []),
            {
              key: "a",
              header: "",
              render: (i) => (
                <RowActions
                  canEdit={can("warehouse", "edit")}
                  canDelete={can("warehouse", "delete")}
                  onEdit={() => setDlg({ t: "edit", item: i })}
                  onDelete={() => setToDelete(i)}
                  extra={
                    can("warehouse", "create") && (
                      <button className="btn btn-ghost px-2 py-1 text-sm font-semibold" onClick={() => setDlg({ t: "receive", item: i })}>
                        {tr("استلام", "Receive")}
                      </button>
                    )
                  }
                />
              ),
            },
          ]}
        />
      )}
      {seeCost && items.data && (
        <p className="mt-2 text-sm text-muted">
          {tr("قيمة المعروض:", "Value shown:")} <span className="num ltr font-semibold text-ink">{usd(total)}</span>
        </p>
      )}
      {dlg === "new" && <MaterialDialog item={null} onClose={() => setDlg(null)} onSaved={done} />}
      {dlg && dlg !== "new" && dlg.t === "edit" && <MaterialDialog item={dlg.item} onClose={() => setDlg(null)} onSaved={done} />}
      {dlg && dlg !== "new" && dlg.t === "receive" && <ReceiveDialog item={dlg.item} onClose={() => setDlg(null)} onSaved={done} />}
      {toDelete && <DeleteConfirm name={pick(toDelete)} path={`/stock/items/${toDelete.id}`} onClose={() => setToDelete(null)} onDone={reload} />}
    </>
  );
}
