import { useI18n } from "../lib/i18n";
import { Icon, ICON } from "./bits";
import { by, type MenuCategory, type MenuData } from "./menuModel";
import { TileArt } from "./TileArt";

/** A big first choice: one kind of bread, or a category that has nothing to do with bread. */
export interface MenuTile {
  id: string;
  nameAr: string;
  nameEn: string;
  sections: MenuCategory[];
  /** The bread already picked by opening this tile. */
  optionId?: string;
}

export function tilesOf(data: MenuData): MenuTile[] {
  const entry = data.groups.find((g) => g.id === data.page.entryGroupId);
  const split = (withEntry: boolean) =>
    data.categories.map((c) => ({ ...c, products: c.products.filter((p) => (!!entry && p.groupIds.includes(entry.id)) === withEntry) })).filter((c) => c.products.length > 0);
  const inBread = split(true);
  return [
    ...(entry && inBread.length ? entry.options.map((o) => ({ id: o.id, nameAr: o.nameAr, nameEn: o.nameEn, sections: inBread, optionId: o.id })) : []),
    ...split(false).map((c) => ({ id: c.id, nameAr: c.nameAr, nameEn: c.nameEn, sections: [c] })),
  ];
}

export function MenuTiles({ tiles, onOpen }: { tiles: MenuTile[]; onOpen: (id: string) => void }) {
  const { lang, tr } = useI18n();
  const pickT = by(lang);
  return (
    <section id="menu" className="mx-auto max-w-5xl scroll-mt-16 px-4 pt-6" aria-label={tr("المنيو", "Menu")}>
      <h2 className="mb-3 text-lg font-bold">{tr("شو جاي على بالك؟", "What are you in the mood for?")}</h2>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        {tiles.map((t) => {
          const products = t.sections.flatMap((s) => s.products);
          // breads share the same sandwiches, so a sandwich photo would repeat on every bread
          const photo = t.optionId ? undefined : products.find((p) => p.photo)?.photo;
          return (
            <button
              key={t.id}
              className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-surface text-start transition duration-200 hover:border-brand/60 active:scale-[0.98] sm:hover:shadow-lg sm:hover:shadow-black/5"
              onClick={() => onOpen(t.id)}
            >
              <span className="grid h-24 w-full place-items-center overflow-hidden bg-brand/10 sm:h-36">
                {photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : <TileArt names={`${t.nameAr} ${t.nameEn}`} className="h-16 w-24 sm:h-24 sm:w-36" />}
              </span>
              <span className="flex w-full flex-1 items-center justify-between gap-2 p-3 sm:p-4">
                <span className="min-w-0">
                  <span className="block text-balance font-bold leading-snug sm:text-lg">{pickT(t, "name")}</span>
                  <span className="mt-0.5 block text-xs text-muted">
                    <span className="num">{products.length}</span> {tr("صنف", products.length === 1 ? "item" : "items")}
                  </span>
                </span>
                <Icon d={ICON.back} className="h-4 w-4 shrink-0 text-faint transition group-hover:text-brand rtl:rotate-180" />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
