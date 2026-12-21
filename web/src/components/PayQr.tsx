import { useState } from "react";
import { useI18n } from "../lib/i18n";
import { Modal } from "./ui";
import { G } from "./Glyph";

export interface PayQr {
  id: string;
  nameAr: string;
  nameEn: string;
  qrImage: string;
}

/** "Pay with Sham Cash": the shop's own pay-to QR picture(s), opened big so a phone can scan it from another phone. */
export function PayQrCard({ qrs, note }: { qrs: PayQr[] | undefined; note?: string }) {
  const { tr, pick } = useI18n();
  const [open, setOpen] = useState<PayQr | null>(null);
  if (!qrs?.length) return null;
  return (
    <div className="rounded-3xl border border-line bg-surface p-4">
      <div className="font-bold">
        <G n="mobile" className="text-brand" /> {tr("ادفع بشام كاش", "Pay with Sham Cash")}</div>
      {note && <p className="mt-0.5 text-sm text-muted">{note}</p>}
      <div className="mt-3 flex flex-wrap gap-3">
        {qrs.map((q) => (
          <button key={q.id} type="button" onClick={() => setOpen(q)} className="grid justify-items-center gap-1 rounded-2xl border border-line p-2 hover:border-muted">
            <img src={q.qrImage} alt={pick(q)} className="h-28 w-28 object-contain" />
            <span className="text-sm font-semibold">{pick(q)}</span>
          </button>
        ))}
      </div>
      {open && (
        <Modal title={pick(open)} onClose={() => setOpen(null)}>
          <div className="grid justify-items-center gap-3">
            <img src={open.qrImage} alt={pick(open)} className="w-full max-w-sm rounded-xl" />
            <p className="text-center text-sm text-muted">{tr("افتح تطبيق شام كاش وامسح الكود، أو نزّل الصورة.", "Open the Sham Cash app and scan the code, or save the picture.")}</p>
            <a className="btn btn-primary" href={open.qrImage} download={`${pick(open)}.png`}>
              <G n="download" /> {tr("نزّل الصورة", "Save picture")}
            </a>
          </div>
        </Modal>
      )}
    </div>
  );
}
