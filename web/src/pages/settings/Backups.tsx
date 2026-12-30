import { useCallback, useEffect, useState } from "react";
import { Empty, Modal, Spinner } from "../../components/ui";
import { get, post } from "../../lib/api";
import { restartShop } from "../../lib/restart";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { useToast } from "../../lib/toast";
import { ResetCard } from "./ResetCard";

interface BackupFile {
  name: string;
  sizeBytes: number;
  createdAt: string;
}

const size = (b: number) => (b < 1024 * 1024 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

export function BackupsTab() {
  const { t, err, fmtDate, tr } = useI18n();
  const { can, me } = useAuth();
  const toast = useToast();
  const [data, setData] = useState<{ folder: string; backups: BackupFile[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const [restore, setRestore] = useState<BackupFile | null>(null);
  const [restarting, setRestarting] = useState(false);
  const restartNow = async () => {
    setRestarting(true);
    try {
      await restartShop();
    } catch (e) {
      toast(err(e), "error");
      setRestarting(false);
    }
  };

  const load = useCallback(async () => {
    setData(await get("/backups"));
    setPending((await get<{ pending: boolean }>("/backups/restore")).pending);
  }, []);
  const doRestore = async () => {
    if (!restore) return;
    try {
      await post("/backups/restore", { name: restore.name });
      setRestore(null);
      await load();
    } catch (e) {
      toast(err(e), "error");
    }
  };
  const cancelRestore = async () => {
    try {
      await post("/backups/restore/cancel");
      await load();
    } catch (e) {
      toast(err(e), "error");
    }
  };
  useEffect(() => {
    load().catch((e) => toast(err(e), "error"));
  }, [load, toast, err]);

  const now = async () => {
    setBusy(true);
    try {
      await post("/backups");
      toast(t("backups.done"));
      await load();
    } catch (e) {
      toast(err(e), "error");
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <Spinner />;
  return (
    <div className="max-w-3xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-muted">{t("backups.subtitle")}</p>
        {can("settings", "edit") && (
          <button className="btn btn-primary" onClick={now} disabled={busy}>
            {busy ? t("common.saving") : t("backups.now")}
          </button>
        )}
      </div>
      {pending && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn bg-warn/10 p-3 text-sm">
          <span>{tr("في نسخة جاهزة للاسترجاع. اضغط «أعد تشغيل المحل الآن» لتنطبق.", "A backup is waiting to be restored. Press “Restart the shop now” to apply it.")}</span>
          {can("settings", "edit") && (
            <span className="flex flex-wrap gap-2">
              <button className="btn btn-primary px-3 py-1 text-sm" onClick={restartNow} disabled={restarting}>
                {restarting ? tr("عم يعيد التشغيل…", "Restarting…") : tr("أعد تشغيل المحل الآن", "Restart the shop now")}
              </button>
              <button className="btn px-3 py-1 text-sm" onClick={cancelRestore} disabled={restarting}>
                {tr("إلغاء الاسترجاع", "Cancel restore")}
              </button>
            </span>
          )}
        </div>
      )}
      <p className="mb-3 text-sm text-muted">
        {t("backups.folder")}: <span className="ltr select-all break-all rounded bg-sunken px-1.5 py-0.5 text-ink">{data.folder}</span>
      </p>
      {data.backups.length === 0 ? (
        <Empty text={t("common.none")} />
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th className="th">{t("backups.date")}</th>
                <th className="th">{t("backups.file")}</th>
                <th className="th text-end">{t("backups.size")}</th>
                <th className="th" />
              </tr>
            </thead>
            <tbody>
              {data.backups.map((b) => (
                <tr key={b.name}>
                  <td className="td">{fmtDate(b.createdAt, true)}</td>
                  <td className="td ltr text-muted">{b.name}</td>
                  <td className="td text-end ltr num">{size(b.sizeBytes)}</td>
                  <td className="td text-end">
                    {can("settings", "edit") && (
                      <>
                        {/* a copy on the owner's own computer survives even if the server is lost */}
                        <a className="btn btn-ghost px-2 py-1 text-sm" href={`/api/backups/download/${encodeURIComponent(b.name)}`} download={b.name}>
                          {tr("تنزيل", "Download")}
                        </a>
                        <button className="btn btn-ghost px-2 py-1 text-sm" onClick={() => setRestore(b)}>
                          {tr("استرجاع", "Restore")}
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {me?.role.systemKey === "admin" && <ResetCard />}
      {restore && (
        <Modal
          title={tr("استرجاع هالنسخة؟", "Restore this backup?")}
          onClose={() => setRestore(null)}
          footer={
            <>
              <button className="btn" onClick={() => setRestore(null)}>
                {t("common.cancel")}
              </button>
              <button className="btn btn-primary" onClick={doRestore}>
                {tr("استرجاع", "Restore")}
              </button>
            </>
          }
        >
          <p className="text-sm">
            {tr(`البيانات رح ترجع متل ما كانت بـ ${fmtDate(restore.createdAt, true)}. الاسترجاع بينطبق لما تعيد تشغيل المحل، والبيانات الحالية بتنحفظ كنسخة احتياطية لحتى تقدر ترجعلها.`, `The data will go back to how it was on ${fmtDate(restore.createdAt, true)}. It applies when you restart the shop; the current data is kept as a backup so you can go back to it.`)}
          </p>
        </Modal>
      )}
    </div>
  );
}
