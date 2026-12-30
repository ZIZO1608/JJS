import { useState } from "react";
import { Field, Modal, TextInput } from "../../components/ui";
import { post } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { useToast } from "../../lib/toast";
import { useData } from "../../lib/useData";

interface ResetInfo {
  status: "none" | "scheduled" | "done" | "missed";
  date?: string;
  doneAt?: string;
  backup?: string;
  lastError?: string;
  today: string;
  counts: Record<"orders" | "clients" | "payments" | "purchases" | "expenses" | "stock_moves" | "box_moves", number>;
}

const WORD = "RESET";

/** Admin only: empty the shop's records once, at midnight on a chosen day. */
export function ResetCard() {
  const { tr, err, fmtDate } = useI18n();
  const toast = useToast();
  const info = useData<ResetInfo>("/reset");
  const [date, setDate] = useState("");
  const [word, setWord] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const r = info.data;
  if (!r) return null;
  const chosen = date || `${Number(r.today.slice(0, 4)) + 1}-01-01`;
  const run = async (path: string, body?: unknown) => {
    setBusy(true);
    try {
      await post(path, body);
      setOpen(false);
      setWord("");
      await info.reload();
    } catch (e) {
      toast(err(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const counts: [string, number][] = [
    [tr("طلبات", "Orders"), r.counts.orders],
    [tr("زبائن", "Clients"), r.counts.clients],
    [tr("دفعات", "Payments"), r.counts.payments],
    [tr("حركات صناديق", "Cash box moves"), r.counts.box_moves],
    [tr("فواتير شراء", "Purchases"), r.counts.purchases],
    [tr("مصاريف", "Expenses"), r.counts.expenses],
    [tr("حركات مخزون", "Stock moves"), r.counts.stock_moves],
  ];
  return (
    <section className="card mt-6 grid gap-3">
      <h2 className="font-bold">{tr("تصفير البيانات", "Reset the data")}</h2>
      {r.status === "scheduled" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn bg-warn/10 p-3 text-sm">
          <span>
            <b>{tr(`البيانات رح تتصفّر لحالها بـ ${fmtDate(r.date!)} الساعة 12 بالليل.`, `The data resets by itself on ${fmtDate(r.date!)} at 00:00.`)}</b>
            {r.lastError && <span className="mt-1 block text-bad">{tr("ما زبطت المحاولة وما انمسح شي. رح يعيد المحاولة:", "The last try failed and nothing was deleted. It will try again:")} <span className="ltr">{r.lastError}</span></span>}
          </span>
          <button className="btn px-3 py-1 text-sm" disabled={busy} onClick={() => run("/reset/cancel")}>
            {tr("إلغاء التصفير", "Cancel the reset")}
          </button>
        </div>
      ) : (
        <>
          <p className="text-sm text-muted">{tr("بيمسح الطلبات والمصاري والكميات والزبائن مرة وحدة، باليوم اللي بتختاره الساعة 12 بالليل. قبلها بتنعمل نسخة احتياطية لحالها.", "Empties orders, money, stock quantities and clients once, at 00:00 on the day you choose. A backup is made first.")}</p>
          {r.status === "done" && r.doneAt && (
            <p className="text-sm">
              {tr(`آخر تصفير: ${fmtDate(r.doneAt, true)}. البيانات القديمة بالنسخة:`, `Last reset: ${fmtDate(r.doneAt, true)}. The old data is in:`)} <span className="ltr break-all text-muted">{r.backup}</span>
            </p>
          )}
          {r.status === "missed" && <p className="text-sm text-bad">{tr("التصفير ما صار: السيرفر كان مطفي وقتها لأكتر من 12 ساعة. ما انمسح شي.", "The reset did not run: the server was off for more than 12 hours. Nothing was deleted.")}</p>}
          <div className="flex flex-wrap items-end gap-3">
            <Field label={tr("اليوم", "Day")} htmlFor="rs-d">
              <TextInput id="rs-d" type="date" value={chosen} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <button className="btn btn-danger" disabled={chosen <= r.today} onClick={() => setOpen(true)}>
              {tr("جدولة التصفير", "Schedule the reset")}
            </button>
          </div>
        </>
      )}
      {open && (
        <Modal
          title={tr("تأكيد تصفير البيانات", "Confirm the data reset")}
          onClose={() => setOpen(false)}
          footer={
            <>
              <button className="btn" onClick={() => setOpen(false)}>
                {tr("إلغاء", "Cancel")}
              </button>
              <button className="btn btn-danger" disabled={busy || word.trim().toUpperCase() !== WORD} onClick={() => run("/reset", { date: chosen, confirm: WORD })}>
                {tr("جدولة التصفير", "Schedule the reset")}
              </button>
            </>
          }
        >
          <div className="grid gap-3 text-sm">
            <p>{tr(`بـ ${fmtDate(chosen)} الساعة 12 بالليل رح ينمسح كل شي مسجّل لوقتها. العدد هلق:`, `On ${fmtDate(chosen)} at 00:00 everything recorded until then is deleted. Right now that is:`)}</p>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl bg-sunken p-3">
              {counts.map(([label, n]) => (
                <li key={label} className="flex justify-between gap-2">
                  <span>{label}</span>
                  <b className="num">{n}</b>
                </li>
              ))}
            </ul>
            <p>{tr("كمان بتنمسح ديون الزبائن وحسابات البوابة والرواتب والسلف والاشتراكات وسجل العمليات.", "Client debts, portal logins, payroll, advances, subscriptions and the activity log are deleted too.")}</p>
            <p>{tr("بيضل: القائمة والأسعار والوصفات، المواد، الموردون ورصيدهم الافتتاحي، الموظفون، المستخدمون والإعدادات.", "Kept: menu, prices and recipes, materials, suppliers and their opening balance, employees, users and settings.")}</p>
            <Field label={tr(`اكتب ${WORD} للتأكيد`, `Type ${WORD} to confirm`)} htmlFor="rs-w">
              <TextInput id="rs-w" dir="ltr" autoComplete="off" value={word} onChange={(e) => setWord(e.target.value)} />
            </Field>
          </div>
        </Modal>
      )}
    </section>
  );
}
