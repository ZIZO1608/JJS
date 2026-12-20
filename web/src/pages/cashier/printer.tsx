import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "../../components/ui";
import { useI18n } from "../../lib/i18n";
import { desktop, getRoll, readDevicePrinters, setRoll, type ReceiptHandoff } from "../../lib/print";

/**
 * Prints a receipt the hidden frame handed up, from this page, so Chrome takes the exact paper size and zero margins
 * (a frame printing itself gets the driver's 82×200 mm paper, blank space and the date/title/address in the margins).
 * Only the receipt shows on paper; on screen it sits off to the side for the moment it takes.
 */
async function printHere(r: ReceiptHandoff) {
  document.getElementById("jjs-print-slot")?.remove();
  document.getElementById("jjs-print-style")?.remove();
  const st = document.createElement("style");
  st.id = "jjs-print-style";
  st.textContent =
    `#jjs-print-slot { position: fixed; left: -10000px; top: 0; width: ${r.widthMm}mm; background: #fff; } ` +
    `@page { size: ${r.widthMm}mm ${r.heightMm}mm; margin: 0 } ` +
    "@media print { html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; height: auto !important; min-height: 0 !important; overflow: visible !important; } " +
    // browser extensions hang their floating buttons on <html> or <body>: none of them may reach the paper
    "body > *:not(#jjs-print-slot), html > *:not(head):not(body) { display: none !important; } #jjs-print-slot { position: static; left: auto; } }";
  const slot = document.createElement("div");
  slot.id = "jjs-print-slot";
  slot.dir = r.dir;
  slot.innerHTML = r.html;
  document.head.appendChild(st);
  document.body.appendChild(slot);
  // the logo is already cached by the frame; still wait for it so it never prints blank
  await Promise.all(
    Array.from(slot.querySelectorAll("img")).map((img) =>
      img.complete ? undefined : new Promise<void>((res) => {
        img.addEventListener("load", () => res(), { once: true });
        img.addEventListener("error", () => res(), { once: true });
        setTimeout(res, 2000);
      }),
    ),
  );
  // desktop app with a receipt printer chosen for this PC: straight to it; otherwise Chrome (silent with --kiosk-printing)
  const api = desktop();
  const cfg = readDevicePrinters();
  let sent = false;
  if (api && cfg.direct && cfg.receipt) {
    try {
      sent = (await api.print({ deviceName: cfg.receipt, widthMm: r.widthMm, heightMm: r.heightMm })).ok;
    } catch {
      sent = false;
    }
  }
  if (!sent) window.print();
  await new Promise((res) => setTimeout(res, 1000));
  slot.remove();
  st.remove();
}

/** One receipt on the page at a time: a second one waits, so it can never replace the first before it printed. */
let printing: Promise<void> = Promise.resolve();
const printInTurn = (r: ReceiptHandoff) => {
  printing = printing.then(() => printHere(r)).catch(() => undefined);
};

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
            /* the roll is in (the cashier said so); the next job just asks again */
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

  // a receipt from one of our frames, ready to print: print it here, then drop that frame
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const r = e.data as ReceiptHandoff | null;
      if (e.origin !== window.location.origin || r?.type !== "jjs-print" || typeof r.html !== "string") return;
      const f = Array.from(frames.current).find((x) => x.contentWindow === e.source);
      if (!f) return;
      frames.current.delete(f);
      f.remove();
      printInTurn(r);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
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
