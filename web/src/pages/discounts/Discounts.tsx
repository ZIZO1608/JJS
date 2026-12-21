import { useMemo, useState } from "react";
import { G, GlyphBadge } from "../../components/Glyph";
import { Illus } from "../../components/Illus";
import { Tabs } from "../../components/Tabs";
import { ConfirmDialog, PageHeader, Spinner, StatusDot } from "../../components/ui";
import { del, put } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { usd } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { useToast } from "../../lib/toast";
import { useData } from "../../lib/useData";
import { OfferEditor, TemplatePicker } from "./OfferEditor";
import { OfferReport } from "./OfferReport";
import { KIND_ICON, KIND_TONE, offerSentence, offerStatus, rangeOf, STATUS_LOOK, TEMPLATES, WHERE, type OfferRule, type ReportRow, type TemplateKey } from "./offerModel";
import { useOfferNames } from "./useOfferNames";

/** Kept for older imports: the rule shape the page edits. */
export type DiscountRule = OfferRule;

type Editing = { rule: OfferRule | null; template: TemplateKey | null };

/** Automatic offers: gift pieces, money off each piece, money or % off the order, with timing, audience and limits. */
export function DiscountsPage() {
  const { tr, pick, lang, err } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<"offers" | "report">("offers");
  const rules = useData<{ rows: OfferRule[] }>("/clients/discount-rules");
  const month = useMemo(() => rangeOf("month"), []);
  const report = useData<{ rows: ReportRow[] }>(`/clients/discount-rules/report?from=${month.from}&to=${month.to}`);
  const { names } = useOfferNames();
  const [choosing, setChoosing] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [toDelete, setToDelete] = useState<OfferRule | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const rows = rules.data?.rows;
  const stats = useMemo(() => new Map((report.data?.rows ?? []).map((r) => [r.ruleId, r])), [report.data]);
  const canCreate = can("clients", "create");

  const toggle = async (r: OfferRule) => {
    setBusyId(r.id);
    try {
      const { id: _id, ...body } = r;
      await put(`/clients/discount-rules/${r.id}`, { ...body, active: !r.active });
      toast(r.active ? tr("انوقف العرض", "Offer paused") : tr("رجع العرض يشتغل", "Offer resumed"));
      await rules.reload();
    } catch (e) {
      toast(err(e), "error");
    } finally {
      setBusyId(null);
    }
  };
  const startNew = (template: TemplateKey) => {
    setChoosing(false);
    setEditing({ rule: null, template });
  };

  return (
    <>
      <PageHeader
        title={tr("الحسومات التلقائية", "Automatic discounts")}
        subtitle={tr(
          "عروض بتنزل لحالها عالطلب: قطع هدية، حسم عالقطعة أو عالفاتورة، بأوقات ولزبائن بتختارهن. البورتال بيقترح عالزبون شو ناقصو ليوصل للعرض.",
          "Offers that apply by themselves: free pieces, money off each piece or off the order, at the times and for the clients you choose. The portal tells the client what is missing to reach an offer.",
        )}
        actions={
          canCreate && (
            <button className="btn btn-primary min-h-10" onClick={() => setChoosing(true)}>
              <G n="plus" /> {tr("عرض جديد", "New offer")}
            </button>
          )
        }
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "offers", label: tr("العروض", "Offers") },
          { key: "report", label: tr("تقرير العروض", "Offers report") },
        ]}
      />

      {tab === "report" ? (
        <OfferReport />
      ) : !rows ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <div className="card mx-auto max-w-xl py-8 text-center">
          <Illus name="food" className="mx-auto mb-3 h-24 w-28" />
          <p className="text-lg font-bold">{tr("ما في عروض لسا", "No offers yet")}</p>
          <p className="mt-1 text-sm text-muted">{tr("ابدأ بواحد من هدول، وبتعدّل كل شي بعدين:", "Start from one of these, and change anything later:")}</p>
          {canCreate && (
            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              {TEMPLATES.filter((t) => t.key !== "order_off").map((t) => (
                <button key={t.key} className="btn min-h-12 flex-col gap-1 py-3" onClick={() => startNew(t.key)}>
                  <G n={t.icon} className="text-xl text-brand" />
                  {tr(t.ar, t.en)}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="grid max-w-5xl gap-3 lg:grid-cols-2">
          {rows.map((r) => {
            const status = offerStatus(r);
            const look = STATUS_LOOK[status];
            const s = stats.get(r.id);
            return (
              <article key={r.id} className={`card flex flex-col gap-3 ${status === "paused" || status === "ended" ? "opacity-80" : ""}`}>
                <div className="flex items-start gap-3">
                  <GlyphBadge n={KIND_ICON[r.kind]} tone={status === "paused" ? "mute" : KIND_TONE[r.kind]} />
                  <div className="min-w-0 flex-1">
                    <h3 className="font-bold leading-snug">{pick(r)}</h3>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <span className="chip">
                        <StatusDot tone={look.tone} />
                        {tr(look.ar, look.en)}
                      </span>
                      <span className="chip">
                        <G n={r.appliesTo === "portal" ? "mobile" : r.appliesTo === "staff" ? "store" : "globe"} className="text-muted" />
                        {tr(WHERE[r.appliesTo].ar, WHERE[r.appliesTo].en)}
                      </span>
                      {!r.stacks && <span className="chip">{tr("لحالو", "Alone")}</span>}
                    </div>
                  </div>
                </div>
                <p className="text-sm leading-relaxed text-ink">{offerSentence(r, names, tr, lang).join(" · ")}</p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-sunken px-3 py-2 text-sm">
                  <span className="text-xs font-semibold text-faint">{tr("هالشهر", "This month")}</span>
                  <span>
                    <b className="num">{(s?.orders ?? 0).toLocaleString("en-US")}</b> {tr("طلب", "orders")}
                  </span>
                  {r.kind === "gift" ? (
                    <span>
                      <b className="num">{(s?.giftQty ?? 0).toLocaleString("en-US")}</b> {tr("قطعة هدية", "free pieces")}
                    </span>
                  ) : (
                    <span>
                      <b className="num ltr">{usd(s?.amountUsd ?? 0)}</b> {tr("حسم", "off")}
                    </span>
                  )}
                </div>
                <div className="mt-auto flex flex-wrap gap-2 border-t border-line pt-3">
                  {can("clients", "edit") && (
                    <>
                      <button className="btn min-h-10 flex-1 sm:flex-none" onClick={() => setEditing({ rule: r, template: null })}>
                        <G n="pencil" /> {tr("تعديل", "Edit")}
                      </button>
                      <button className="btn min-h-10 flex-1 sm:flex-none" disabled={busyId === r.id} onClick={() => void toggle(r)}>
                        <G n={r.active ? "pause" : "refresh"} /> {r.active ? tr("وقّف", "Pause") : tr("شغّل", "Resume")}
                      </button>
                    </>
                  )}
                  {can("clients", "delete") && (
                    <button className="btn btn-ghost btn-danger min-h-10 sm:ms-auto" onClick={() => setToDelete(r)} aria-label={tr("حذف", "Delete")}>
                      <G n="trash" /> <span className="sm:hidden lg:inline">{tr("حذف", "Delete")}</span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {choosing && <TemplatePicker onPick={startNew} onClose={() => setChoosing(false)} />}
      {editing && (
        <OfferEditor
          rule={editing.rule}
          template={editing.template}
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
