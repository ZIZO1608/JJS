import { useState } from "react";
import { G } from "../../components/Glyph";
import { Empty, Spinner, TextInput } from "../../components/ui";
import { usd } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { useData } from "../../lib/useData";
import { KIND_ICON, rangeOf, type ReportRow } from "./offerModel";

type Quick = "today" | "week" | "month" | "last_month";

/** How each offer did between two dates. Money comes in USD and shows in pounds while the dollar is hidden. */
export function OfferReport() {
  const { tr, pick } = useI18n();
  const [range, setRange] = useState(() => rangeOf("month"));
  const [quick, setQuick] = useState<Quick | null>("month");
  const ok = !!range.from && !!range.to && range.from <= range.to;
  const report = useData<{ rows: ReportRow[] }>(ok ? `/clients/discount-rules/report?from=${range.from}&to=${range.to}` : null);
  const rows = report.data?.rows;
  const total = (rows ?? []).reduce(
    (s, r) => ({
      orders: s.orders + r.orders,
      clients: s.clients + r.clients,
      amountUsd: s.amountUsd + r.amountUsd,
      giftQty: s.giftQty + r.giftQty,
      giftValueUsd: s.giftValueUsd + r.giftValueUsd,
      giftCostUsd: s.giftCostUsd + r.giftCostUsd,
      salesUsd: s.salesUsd + r.salesUsd,
    }),
    { orders: 0, clients: 0, amountUsd: 0, giftQty: 0, giftValueUsd: 0, giftCostUsd: 0, salesUsd: 0 },
  );
  const quicks: { key: Quick; label: string }[] = [
    { key: "today", label: tr("اليوم", "Today") },
    { key: "week", label: tr("هالأسبوع", "This week") },
    { key: "month", label: tr("هالشهر", "This month") },
    { key: "last_month", label: tr("الشهر الماضي", "Last month") },
  ];
  const cols: { key: keyof typeof total; label: string; money?: boolean }[] = [
    { key: "orders", label: tr("طلبات", "Orders") },
    { key: "clients", label: tr("زبائن", "Clients") },
    { key: "amountUsd", label: tr("الحسم", "Money off"), money: true },
    { key: "giftQty", label: tr("قطع هدية", "Free pieces") },
    { key: "giftValueUsd", label: tr("قيمة الهدايا", "Gift value"), money: true },
    { key: "giftCostUsd", label: tr("كلفة الهدايا", "Gift cost"), money: true },
    { key: "salesUsd", label: tr("مبيعات هالطلبات", "Sales of these orders"), money: true },
  ];
  const cell = (v: number, isMoney?: boolean) => (isMoney ? usd(v) : v.toLocaleString("en-US"));

  return (
    <div className="grid gap-4">
      <div className="card grid gap-3">
        <div className="flex flex-wrap gap-2">
          {quicks.map((q) => (
            <button
              key={q.key}
              type="button"
              aria-pressed={quick === q.key}
              onClick={() => {
                setQuick(q.key);
                setRange(rangeOf(q.key));
              }}
              className={`min-h-10 rounded-full border px-4 text-sm font-semibold ${quick === q.key ? "border-brand bg-brand/10 text-brand" : "border-line text-ink hover:border-brand/50"}`}
            >
              {q.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:max-w-md">
          <label className="min-w-0">
            <span className="label">{tr("من", "From")}</span>
            <TextInput
              type="date"
              value={range.from}
              max={range.to || undefined}
              onChange={(e) => {
                setQuick(null);
                setRange({ ...range, from: e.target.value });
              }}
            />
          </label>
          <label className="min-w-0">
            <span className="label">{tr("لـ", "To")}</span>
            <TextInput
              type="date"
              value={range.to}
              min={range.from || undefined}
              onChange={(e) => {
                setQuick(null);
                setRange({ ...range, to: e.target.value });
              }}
            />
          </label>
        </div>
      </div>

      {!ok ? (
        <Empty art={false} text={tr("اختار تاريخ بداية قبل النهاية.", "Pick a start before the end.")} />
      ) : !rows ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Empty art="receipt" text={tr("ما في ولا طلب أخد عرض بهالفترة.", "No order got an offer in this period.")} />
      ) : (
        <>
          {/* totals on top, for a quick look */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Box label={tr("طلبات أخدت عرض", "Orders with an offer")} value={cell(total.orders)} />
            <Box label={tr("الحسومات", "Money off")} value={cell(total.amountUsd, true)} />
            <Box label={tr("قطع هدية", "Free pieces")} value={cell(total.giftQty)} sub={total.giftQty ? tr(`كلفتها ${usd(total.giftCostUsd)}`, `cost ${usd(total.giftCostUsd)}`) : undefined} />
            <Box label={tr("مبيعات هالطلبات", "Sales of these orders")} value={cell(total.salesUsd, true)} />
          </div>

          {/* phones: a card per offer */}
          <div className="grid gap-3 md:hidden">
            {rows.map((r) => (
              <div key={r.ruleId} className="card">
                <div className="mb-2 flex items-center gap-2 font-bold">
                  <G n={KIND_ICON[r.kind] ?? "tag"} className="text-brand" />
                  <span className="min-w-0 truncate">{pick(r)}</span>
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
                  {cols.map((c) => (
                    <div key={c.key} className="flex min-w-0 flex-col">
                      <dt className="text-xs text-faint">{c.label}</dt>
                      <dd className="num ltr text-start font-semibold">{cell(r[c.key], c.money)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>

          {/* desktop: a table with a total row */}
          <div className="card hidden overflow-x-auto p-0 md:block">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr>
                  <th className="th">{tr("العرض", "Offer")}</th>
                  {cols.map((c) => (
                    <th key={c.key} className="th text-end">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.ruleId}>
                    <td className="td font-semibold">
                      <span className="inline-flex items-center gap-2">
                        <G n={KIND_ICON[r.kind] ?? "tag"} className="text-brand" />
                        {pick(r)}
                      </span>
                    </td>
                    {cols.map((c) => (
                      <td key={c.key} className="td num ltr text-end">
                        {cell(r[c.key], c.money)}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="bg-sunken font-bold">
                  <td className="td">{tr("المجموع", "Total")}</td>
                  {cols.map((c) => (
                    <td key={c.key} className="td num ltr text-end">
                      {c.key === "clients" ? "—" : cell(total[c.key], c.money)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <p className="text-xs text-faint">{tr("قيمة الهدايا بسعر الزبون، والكلفة حسب الوصفة وقت الطلب. الطلب اللي أخد أكتر من عرض بينحسب مع كل عرض.", "Gift value is at the client's price; cost is the recipe cost at order time. An order with several offers counts under each.")}</p>
        </>
      )}
    </div>
  );
}

function Box({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card min-w-0">
      <div className="text-sm text-muted">{label}</div>
      <div className="num ltr mt-1 truncate text-start text-xl font-bold">{value}</div>
      {sub && <div className="mt-0.5 truncate text-xs text-faint">{sub}</div>}
    </div>
  );
}
