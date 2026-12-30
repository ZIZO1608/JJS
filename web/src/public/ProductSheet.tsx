import { useState } from "react";
import { money } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { Sheet } from "../portal/shared";
import { Icon, ICON, Stepper } from "./bits";
import { amountText, by, groupsOf, ingredientsOf, lineAmounts, MAX_QTY, minOf, removableOf, type BasketLine, type MenuData, type MenuGroup, type MenuProduct } from "./menuModel";

/** Make one product your way: bread, add-ons, and what to leave out. */
export function ProductSheet({
  p,
  data,
  line,
  entryOption,
  onClose,
  onSave,
}: {
  p: MenuProduct;
  data: MenuData;
  /** The basket line being changed; none when adding. */
  line?: BasketLine;
  /** The bread chosen on the first screen. */
  entryOption?: string;
  onClose: () => void;
  onSave: (line: Omit<BasketLine, "key">) => void;
}) {
  const { lang, tr } = useI18n();
  const pickT = by(lang);
  const groups = groupsOf(p, data);
  const removable = removableOf(p, data);
  const main = removable.length ? ingredientsOf(p)[0] : undefined;
  const [chosen, setChosen] = useState<string[]>(() => line?.optionIds ?? groups.flatMap((g) => g.options.filter((o) => o.id === entryOption).map((o) => o.id)));
  const [without, setWithout] = useState<string[]>(line?.without ?? []);
  const [qty, setQty] = useState(line?.qty ?? 1);

  const picked = (g: MenuGroup) => g.options.filter((o) => chosen.includes(o.id));
  const toggle = (g: MenuGroup, id: string) =>
    setChosen((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      if (g.maxSelect === 1) return [...cur.filter((x) => !g.options.some((o) => o.id === x)), id];
      return picked(g).length >= g.maxSelect ? cur : [...cur, id];
    });
  const missing = groups.find((g) => picked(g).length < minOf(g, data));
  const total = amountText(lineAmounts(p, groups.flatMap(picked), qty), lang);
  const chip = "inline-flex min-h-11 items-center gap-2 rounded-full border-2 px-3.5 py-1.5 text-sm font-semibold transition active:scale-95";

  return (
    <Sheet
      title={pickT(p, "name")}
      onClose={onClose}
      footer={
        <div className="flex items-center gap-3">
          <Stepper qty={qty} min={1} onChange={(d) => setQty(Math.max(1, Math.min(MAX_QTY, qty + d)))} tr={tr} />
          <button
            className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full bg-ink px-5 font-semibold text-bg transition active:scale-[0.98] disabled:opacity-50"
            disabled={!!missing}
            onClick={() => onSave({ productId: p.id, optionIds: chosen, without, qty })}
          >
            {missing ? tr(`اختار ${pickT(missing, "name")}`, `Choose: ${pickT(missing, "name")}`) : line ? tr("احفظ التعديل", "Save") : tr("أضف للطلب", "Add to order")}
            {!missing && total && <span className="num ltr opacity-80">{total}</span>}
          </button>
        </div>
      }
    >
      {p.photo && <img src={p.photo} alt="" className="mb-4 aspect-[16/9] w-full rounded-2xl object-cover" />}
      <div className="grid gap-6">
        {groups.map((g) => (
          <fieldset key={g.id}>
            <legend className="mb-2 flex w-full items-baseline justify-between gap-3 font-bold">
              {pickT(g, "name")}
              <span className="text-xs font-normal text-muted">
                {minOf(g, data) > 0 ? tr("لازم تختار", "Required") : tr("اختياري", "Optional")}
                {g.maxSelect > 1 ? tr(` · حتى ${g.maxSelect}`, ` · up to ${g.maxSelect}`) : ""}
              </span>
            </legend>
            <div className="flex flex-wrap gap-2">
              {g.options.map((o) => {
                const on = chosen.includes(o.id);
                return (
                  <button key={o.id} aria-pressed={on} onClick={() => toggle(g, o.id)} className={`${chip} ${on ? "border-brand bg-brand/10" : "border-line"}`}>
                    {on && <Icon d={ICON.check} className="h-4 w-4 text-brand" />}
                    {pickT(o, "name")}
                    {!!o.priceDelta && o.currency && (
                      <span className="font-normal text-muted num ltr">
                        {o.priceDelta > 0 ? "+" : ""}
                        {money(o.priceDelta, o.currency, lang)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
        {main && (
          <fieldset>
            <legend className="mb-1 font-bold">{tr("شو جوّاها", "What's inside")}</legend>
            <p className="mb-3 text-sm text-muted">{tr("اكبس على يلي ما بدك ياه لنشيله.", "Tap anything you don't want and we'll leave it out.")}</p>
            <div className="flex flex-wrap gap-2">
              <span className="inline-flex min-h-11 items-center rounded-full bg-sunken px-3.5 text-sm font-semibold">{lang === "ar" ? main.ar : main.en}</span>
              {removable.map((i) => {
                const off = without.includes(i.ar);
                const name = lang === "ar" ? i.ar : i.en;
                return (
                  <button
                    key={i.ar}
                    aria-pressed={off}
                    aria-label={tr(`بدون ${name}`, `No ${name}`)}
                    onClick={() => setWithout(off ? without.filter((x) => x !== i.ar) : [...without, i.ar])}
                    className={`${chip} ${off ? "border-dashed border-bad/50 bg-bad/5 text-bad" : "border-line"}`}
                  >
                    <span className={off ? "line-through" : ""}>{name}</span>
                    <Icon d={off ? ICON.plus : ICON.close} className="h-3.5 w-3.5 opacity-60" />
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}
      </div>
    </Sheet>
  );
}
