import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, DATA_CHANGED, get, post, RELOAD_DATA } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useToast } from "../lib/toast";

type Label = { ar: string; en: string } | null;
interface UndoState {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: Label;
  redoLabel: Label;
}

const typing = (el: Element | null) =>
  !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el as HTMLElement).isContentEditable);

function Arrow({ redo }: { redo?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className={`h-5 w-5 ${redo ? "-scale-x-100" : ""}`} aria-hidden>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  );
}

/** Admin-only undo / redo of recent changes to menu, clients, suppliers and other lists (not money or stock). */
export function UndoButtons({ keys = true, className = "" }: { keys?: boolean; className?: string }) {
  const { tr, pick } = useI18n();
  const toast = useToast();
  const [s, setS] = useState<UndoState | null>(null);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    try {
      setS(await get<UndoState>("/undo/state"));
    } catch {
      /* offline or logged out: keep the buttons as they were */
    }
  }, []);

  useEffect(() => {
    void refresh();
    // a write fires many times on some screens; one check shortly after is enough
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 300);
    };
    window.addEventListener(DATA_CHANGED, soon);
    window.addEventListener("focus", soon);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(DATA_CHANGED, soon);
      window.removeEventListener("focus", soon);
    };
  }, [refresh]);

  const run = useCallback(
    async (kind: "undo" | "redo") => {
      if (busy.current) return;
      busy.current = true;
      try {
        const r = await post<UndoState & { label: { ar: string; en: string } }>(`/undo/${kind}`);
        setS(r);
        toast(`${kind === "undo" ? tr("تراجعنا عن", "Undone") : tr("رجّعنا", "Redone")}: ${pick(r.label)}`);
        window.dispatchEvent(new Event(RELOAD_DATA));
      } catch (e) {
        if (e instanceof ApiError && (e.code === "changed_since" || e.code === "in_use" || e.code === "gone")) {
          toast(
            kind === "undo"
              ? tr("ما فينا نتراجع عن هالتغيير بأمان لأنو تغيّر بعدين. جرّب مرة تانية للي قبله.", "That change was changed again since, so it can't be undone safely. Try again for the one before.")
              : tr("ما فينا نرجّع هالتغيير بأمان لأنو تغيّر بعدين.", "That change was changed again since, so it can't be redone safely."),
            "error",
          );
          window.dispatchEvent(new Event(RELOAD_DATA));
        } else {
          toast(tr("ما زبط، جرّب مرة تانية.", "That didn't work, try again."), "error");
        }
        void refresh();
      } finally {
        busy.current = false;
      }
    },
    [pick, refresh, toast, tr],
  );

  useEffect(() => {
    // a second copy (the phone menu) leaves the shortcut keys to the header one, so Ctrl+Z runs once
    if (!keys) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || typing(document.activeElement)) return;
      const k = e.key.toLowerCase();
      const kind = k === "z" && !e.shiftKey ? "undo" : k === "y" || (k === "z" && e.shiftKey) ? "redo" : null;
      if (!kind) return;
      // an open dialog has its own focus: leave the keys alone there
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      if (kind === "undo" ? s?.canUndo : s?.canRedo) void run(kind);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys, run, s]);

  const btn = "grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-sunken hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent";
  const undoTitle = s?.undoLabel ? `${tr("تراجع", "Undo")}: ${pick(s.undoLabel)} (Ctrl+Z)` : tr("ما في شي نتراجع عنه", "Nothing to undo");
  const redoTitle = s?.redoLabel ? `${tr("إعادة", "Redo")}: ${pick(s.redoLabel)} (Ctrl+Y)` : tr("ما في شي نرجّعه", "Nothing to redo");
  return (
    <div data-tour="undo" className={`flex items-center ${className}`} role="group" aria-label={tr("تراجع وإعادة", "Undo and redo")}>
      {/* the arrows point the reading way: back is to the right in Arabic */}
      <button type="button" className={btn} disabled={!s?.canUndo} onClick={() => void run("undo")} title={undoTitle} aria-label={undoTitle}>
        <span className="grid rtl:-scale-x-100">
          <Arrow />
        </span>
      </button>
      <button type="button" className={btn} disabled={!s?.canRedo} onClick={() => void run("redo")} title={redoTitle} aria-label={redoTitle}>
        <span className="grid rtl:-scale-x-100">
          <Arrow redo />
        </span>
      </button>
    </div>
  );
}
