import { ORDER_QTY_MAX } from "@shared/orderQty";
import { useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { useI18n } from "../lib/i18n";
import { DateField } from "./DateField";
import { Dropdown } from "./Dropdown";
import { Illus, type IllusName } from "./Illus";

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold leading-tight">{title}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-muted">{subtitle}</p>}
      </div>
      {actions && <div data-tour="page-actions" className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Field({ label, error, hint, children, htmlFor }: { label: string; error?: string; hint?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="min-w-0">
      <label className="label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {error ? <p className="mt-1 text-sm text-bad">{error}</p> : hint ? <p className="mt-1 text-xs text-faint">{hint}</p> : null}
    </div>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  if (props.type === "date" || props.type === "month") return <DateField {...props} />;
  return <input {...props} className={`input ${props.className ?? ""}`} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <Dropdown {...props} />;
}

/** Order quantity: type any whole number (1, 2, 3…) or use − and +. With `removable`, going below 1 removes the line (sends 0). */
export function QtySelect({ value, onChange, removable, className = "" }: { value: number; onChange: (qty: number) => void; removable?: boolean; className?: string }) {
  const { tr } = useI18n();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const clamp = (n: number) => Math.min(ORDER_QTY_MAX, Math.max(1, Math.round(n)));
  const commit = (raw: string) => {
    const n = Number(raw.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))));
    if (!raw.trim() || !Number.isFinite(n) || n < 1) return setText(String(value));
    const q = clamp(n);
    setText(String(q));
    if (q !== value) onChange(q);
  };
  return (
    <div className={`flex items-stretch overflow-hidden rounded-xl border border-line bg-surface ${className}`} dir="ltr">
      <button
        type="button"
        className="px-2.5 text-lg font-bold text-muted hover:bg-line/40 disabled:opacity-40"
        aria-label={value <= 1 && removable ? tr("إزالة", "Remove") : tr("نقّص", "Less")}
        disabled={value <= 1 && !removable}
        onClick={() => onChange(value <= 1 ? 0 : value - 1)}
      >
        {value <= 1 && removable ? "×" : "−"}
      </button>
      <input
        className="num w-full min-w-0 bg-transparent py-2 text-center font-semibold outline-none"
        inputMode="numeric"
        aria-label={tr("الكمية", "Quantity")}
        value={text}
        onChange={(e) => setText(e.target.value.replace(/[^0-9٠-٩]/g, ""))}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && commit((e.target as HTMLInputElement).value)}
        onFocus={(e) => e.target.select()}
      />
      <button type="button" className="px-2.5 text-lg font-bold text-muted hover:bg-line/40 disabled:opacity-40" aria-label={tr("زيد", "More")} disabled={value >= ORDER_QTY_MAX} onClick={() => onChange(clamp(value + 1))}>
        +
      </button>
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const first = ref.current?.querySelector<HTMLElement>("input,select,textarea,button");
    first?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 grid place-items-center overflow-auto bg-black/50 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`w-full ${wide ? "max-w-2xl" : "max-w-md"} rounded-2xl bg-surface p-5 shadow-2xl`}>
        <h2 className="mb-4 text-lg font-bold">{title}</h2>
        {children}
        {footer && <div className="mt-5 flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ text, onConfirm, onClose, danger = true }: { text: string; onConfirm: () => void; onClose: () => void; danger?: boolean }) {
  const { t } = useI18n();
  return (
    <Modal
      title={text}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button className={`btn btn-primary ${danger ? "!border-bad !bg-bad !text-white" : ""}`} onClick={onConfirm}>
            {t("common.delete")}
          </button>
        </>
      }
    >
      <span />
    </Modal>
  );
}

export function StatusDot({ tone }: { tone: "good" | "warn" | "bad" | "mute" }) {
  const c = { good: "bg-good", warn: "bg-warn", bad: "bg-bad", mute: "bg-faint" }[tone];
  return <span className={`inline-block h-2 w-2 rounded-full ${c}`} aria-hidden />;
}

/** Empty list / nothing to show. `art="done"` for the happy "all caught up" case, `art={false}` for none. */
export function Empty({ text, art = "empty" }: { text: string; art?: IllusName | false }) {
  return (
    <div className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-faint">
      {art && <Illus name={art} className="mb-2 h-16 w-20" />}
      <p className={art === "done" ? "font-medium text-muted" : ""}>{text}</p>
    </div>
  );
}

export function Spinner() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-2 py-10 text-faint" role="status">
      <span className="jj-dots flex gap-1.5" aria-hidden>
        <span className="h-2 w-2 rounded-full bg-brand" />
        <span className="h-2 w-2 rounded-full bg-brand" />
        <span className="h-2 w-2 rounded-full bg-brand" />
      </span>
      <span className="text-sm">{t("app.loading")}</span>
    </div>
  );
}
