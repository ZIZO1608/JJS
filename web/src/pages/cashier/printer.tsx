import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "../../components/ui";
import { useI18n } from "../../lib/i18n";
import { getRoll, readDevicePrinters, setRoll } from "../../lib/print";

/**
 * Prints a receipt without opening a window: the normal receipt page loads in a hidden frame and prints itself.
 * Chrome started with --kiosk-printing sends it straight to the default printer (the XP-236B Invoices);
 * a normal Chrome shows its print box over the cashier, and the cashier presses Enter.
 * When labels and receipts share one printer and the label roll is in, it asks to swap the roll first.
 */
export function useReceiptPrinter() {
  const { tr } = useI18n();
  const frames = useRef(new Set<HTMLIFrameElement>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const [answer, setAnswer] = useState<((ok: boolean) => void) | null>(null);

  const askSwap = () =>
    new Promise<boolean>((resolve) =>
      setAnswer(() => (ok: boolean) => {
        setAnswer(null);
        resolve(ok);
      }),
    );

  const printOne = async (orderId: string) => {
    if (readDevicePrinters().sharedRoll) {
      try {
        const r = await getRoll();
        if (r.roll !== "receipt") {
          if (!(await askSwap())) return;
          try {
            await setRoll("receipt");
          } catch {
            /* the receipt page asks again if this didn't save */
          }
        }
      } catch {
        /* server unreachable: print anyway rather than block the sale */
      }
    }
    const f = document.createElement("iframe");
    f.title = "receipt";
    f.setAttribute("aria-hidden", "true");
    f.tabIndex = -1;
    // off screen but laid out (a display:none frame measures 0 and prints blank)
    Object.assign(f.style, { position: "fixed", left: "-10000px", top: "0", width: "420px", height: "1200px", border: "0", opacity: "0", pointerEvents: "none" });
    f.src = `/print/receipt/${encodeURIComponent(orderId)}`;
    document.body.appendChild(f);
    frames.current.add(f);
    // each receipt keeps its own frame until it has surely printed, so a fast next sale never cancels it
    setTimeout(() => {
      f.remove();
      frames.current.delete(f);
    }, 60_000);
  };

  /** One after the other: a second sale waits while the cashier is still swapping the roll for the first. */
  const print = useCallback((orderId: string) => {
    queue.current = queue.current.then(() => printOne(orderId)).catch(() => undefined);
    return queue.current;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const open = frames.current;
    return () => open.forEach((f) => f.remove());
  }, []);

  const dialog = answer ? (
    <Modal
      title={tr("🧾 حط رول الفواتير", "🧾 Put the receipt roll in")}
      onClose={() => answer(false)}
      footer={
        <>
          <button className="btn" onClick={() => answer(false)}>
            {tr("بلا طباعة", "Skip printing")}
          </button>
          <button className="btn btn-primary px-6" autoFocus onClick={() => answer(true)}>
            {tr("حطيته — اطبع", "Done — print")}
          </button>
        </>
      }
    >
      <p className="text-sm text-muted">{tr("بالطابعة هلق رول الملصقات. بدّله برول الفواتير 80 ملم وبعدين اضغط «اطبع».", "The label roll is in the printer now. Swap in the 80 mm receipt roll, then press “print”.")}</p>
    </Modal>
  ) : null;

  return useMemo(() => ({ print, dialog }), [print, dialog]);
}
