import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { setMoneyDisplay, type MoneyDisplay } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { G } from "../components/Glyph";
import { Icon, ICON, Stepper, Thumb, WaIcon } from "./bits";
import { amountText, by, customisable, lineAmounts, lineKey, MAX_QTY, readBasket, resolveLines, saveBasket, sumAmounts, type BasketLine, type MenuData, type MenuProduct } from "./menuModel";
import { MenuTiles, tilesOf } from "./MenuTiles";
import { ProductSheet } from "./ProductSheet";


function useMenu() {
  const [data, setData] = useState<MenuData | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "off" | "error">("loading");
  useEffect(() => {
    let alive = true;
    fetch("/api/public/menu", { headers: { Accept: "application/json" } })
      .then(async (r) => {
        if (!alive) return;
        if (r.status === 404) return setState("off");
        if (!r.ok) return setState("error");
        const body = (await r.json()) as MenuData & { display?: MoneyDisplay };
        setMoneyDisplay(body.display);
        setData(body);
        setState("ok");
      })
      .catch(() => alive && setState("error"));
    return () => {
      alive = false;
    };
  }, []);
  return { data, state };
}

/** Which category is on screen now, so its chip lights up while scrolling. */
function useActiveSection(ids: string[]) {
  const [active, setActive] = useState(ids[0] ?? "");
  const key = ids.join(",");
  useEffect(() => {
    if (!ids.length) return;
    setActive((a) => (ids.includes(a) ? a : (ids[0] ?? "")));
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id.slice(2), e.isIntersecting);
        const first = ids.find((id) => seen.get(id));
        if (first) setActive(first);
      },
      // the band just under the sticky header + chips
      { rootMargin: "-130px 0px -55% 0px" },
    );
    for (const id of ids) {
      const el = document.getElementById(`c-${id}`);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return active;
}

const FooterLink = ({ href, icon, children, external }: { href: string; icon: ReactNode; children: ReactNode; external?: boolean }) => (
  <a className="inline-flex items-center gap-2 text-muted transition hover:text-ink" href={href} {...(external ? { target: "_blank", rel: "noreferrer" } : {})}>
    <span className="grid h-7 w-7 place-items-center rounded-full bg-sunken">{icon}</span>
    {children}
  </a>
);

function Skeleton() {
  return (
    <div className="min-h-screen bg-bg" aria-busy="true">
      <div className="h-[57px] border-b border-line/70" />
      <div className="mx-auto max-w-5xl animate-pulse px-4 py-12 motion-reduce:animate-none">
        <div className="h-10 w-2/3 max-w-md rounded-lg bg-sunken" />
        <div className="mt-4 h-5 w-1/2 max-w-sm rounded bg-sunken" />
        <div className="mt-8 flex gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-8 w-24 rounded-full bg-sunken" />
          ))}
        </div>
        <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-32 rounded-2xl bg-sunken sm:h-72" />
          ))}
        </div>
      </div>
    </div>
  );
}

/** The open tile lives in the address (?show=…), so the phone's back button returns to the tiles. */
function useShown() {
  const read = () => new URLSearchParams(window.location.search).get("show") ?? "";
  const [shown, setShown] = useState(read);
  useEffect(() => {
    const onPop = () => setShown(read());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const go = (id: string) => {
    window.history.pushState(null, "", `${window.location.pathname}${id ? `?show=${encodeURIComponent(id)}` : ""}`);
    setShown(id);
    window.scrollTo({ top: 0 });
  };
  return [shown, go] as const;
}

export function PublicMenu() {
  const { lang, setLang, tr } = useI18n();
  const { data, state } = useMenu();
  const [basket, setBasket] = useState<BasketLine[]>(readBasket);
  const [shown, show] = useShown();
  /** The product being made: a new one, or a basket line being changed. */
  const [making, setMaking] = useState<{ p: MenuProduct; line?: BasketLine } | null>(null);
  const [open, setOpen] = useState(false);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [who, setWho] = useState({ name: "", address: "", note: "" });
  const chipsRef = useRef<HTMLDivElement>(null);
  const pickT = by(lang);

  useEffect(() => saveBasket(basket), [basket]);
  useEffect(() => {
    if (data) document.title = `${pickT(data.business, "name")} · ${tr("المنيو", "Menu")}`;
  }, [data, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  const tiles = useMemo(() => (data ? tilesOf(data) : []), [data]);
  // one tile is no choice: show the products straight away
  const tiled = tiles.length > 1;
  const tile = tiled ? tiles.find((t) => t.id === shown) : undefined;
  const atTiles = tiled && !tile;
  const cats = useMemo(() => (tile ? tile.sections : atTiles ? [] : (data?.categories ?? []).filter((c) => c.products.length)), [data, tile, atTiles]);
  const active = useActiveSection(cats.map((c) => c.id));

  // keep the lit chip in view on phones, where the chip row scrolls sideways
  useEffect(() => {
    const chip = chipsRef.current?.querySelector<HTMLElement>(`[data-cat="${active}"]`);
    chip?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  }, [active]);

  // the order sheet: Esc closes it and the page behind doesn't scroll
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
      setConfirmEmpty(false);
    };
  }, [open]);

  // items, breads and ingredients the shop has since taken off the menu are forgotten
  const lines = data ? resolveLines(basket, data) : [];
  const count = lines.reduce((s, l) => s + l.qty, 0);
  const totalText = amountText(sumAmounts(lines.map((l) => l.amounts)), lang);

  const setQty = (key: string, qty: number) => setBasket((b) => (qty <= 0 ? b.filter((l) => l.key !== key) : b.map((l) => (l.key === key ? { ...l, qty: Math.min(MAX_QTY, qty) } : l))));
  /** Adds a line, or puts it in place of the one being changed; the same sandwich made the same way is one line. */
  const put = (line: Omit<BasketLine, "key">, replaces?: string) =>
    setBasket((b) => {
      const key = lineKey(line);
      const at = b.findIndex((l) => l.key === replaces);
      const rest = b.filter((l) => l.key !== replaces);
      const same = rest.find((l) => l.key === key);
      if (same) return rest.map((l) => (l.key === key ? { ...l, qty: Math.min(MAX_QTY, l.qty + line.qty) } : l));
      const next = { ...line, key };
      return at < 0 ? [...rest, next] : [...rest.slice(0, at), next, ...rest.slice(at)];
    });
  const entryOption = tile?.optionId;

  // the sheet closes itself once the last item is taken out
  useEffect(() => {
    if (open && count === 0) setOpen(false);
  }, [open, count]);

  if (state === "loading") return <Skeleton />;
  if (state !== "ok" || !data) {
    return (
      <div className="grid min-h-screen place-items-center bg-bg p-6 text-center">
        <div className="pm-up max-w-sm">
          <img src="/logo.png" alt="" className="mx-auto mb-5 h-20 w-auto" />
          <p className="text-lg font-semibold">
            {state === "off"
              ? tr("المنيو مش متاح هلّق.", "The menu isn't available right now.")
              : tr("ما قدرنا نفتح المنيو. جرّب كمان شوي.", "We couldn't load the menu. Please try again shortly.")}
          </p>
          {state === "error" && (
            <button
              className="mt-5 rounded-full bg-ink px-5 py-2 text-sm font-semibold text-bg transition hover:opacity-90 active:scale-95"
              onClick={() => window.location.reload()}
            >
              {tr("جرّب مرة تانية", "Try again")}
            </button>
          )}
        </div>
      </div>
    );
  }

  const { business: biz, page } = data;
  const name = pickT(biz, "name");
  const wa = page.whatsapp.replace(/\D/g, "");
  const waUrl = (text: string) => `https://wa.me/${wa}?text=${encodeURIComponent(text)}`;
  const detailOf = (l: (typeof lines)[number]) => [...l.options.map((o) => pickT(o, "name")), ...l.without.map((w) => tr(`بدون ${w.ar}`, `no ${w.en}`))].join(tr("، ", ", "));
  const orderText = () =>
    [
      tr(`مرحبا ${name}، بدي اطلب:`, `Hi ${name}, I'd like to order:`),
      ...lines.map((l) => `• ${l.qty} × ${pickT(l.p, "name")}${detailOf(l) ? ` [${detailOf(l)}]` : ""}${amountText(l.amounts, lang) ? ` (${amountText(l.amounts, lang)})` : ""}`),
      totalText ? `${tr("المجموع", "Total")}: ${totalText}` : "",
      who.name.trim() ? `${tr("الاسم", "Name")}: ${who.name.trim()}` : "",
      who.address.trim() ? `${tr("العنوان", "Address")}: ${who.address.trim()}` : "",
      who.note.trim() ? `${tr("ملاحظة", "Note")}: ${who.note.trim()}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  const hello = tr(`مرحبا ${name} 👋`, `Hi ${name} 👋`);

  return (
    <div className="min-h-screen bg-bg">
      {/* header */}
      <header className="sticky top-0 z-30 border-b border-line/70 bg-bg/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
          <a href="#top" className="flex min-w-0 items-center gap-2.5" aria-label={name}>
            <img src={biz.logo || "/logo.png"} alt="" className="h-9 w-auto" />
            <span className="truncate text-lg font-bold">{name}</span>
          </a>
          <div className="ms-auto flex items-center gap-1.5">
            <button
              className="rounded-full px-3 py-1.5 text-sm font-semibold text-muted transition hover:bg-sunken hover:text-ink"
              onClick={() => setLang(lang === "ar" ? "en" : "ar")}
            >
              {lang === "ar" ? "English" : "عربي"}
            </button>
            {wa && (
              <a
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#25d366] px-3 text-sm font-semibold text-white transition hover:brightness-95 active:scale-95"
                href={waUrl(hello)}
                target="_blank"
                rel="noreferrer"
                aria-label={tr("واتساب", "WhatsApp")}
              >
                <WaIcon className="h-4 w-4" />
                <span className="hidden sm:inline">{tr("واتساب", "WhatsApp")}</span>
              </a>
            )}
          </div>
        </div>
      </header>

      {/* hero: gone once a tile is open, shorter when the tiles follow it */}
      {!tile && (
      <section id="top" className="relative scroll-mt-20 overflow-hidden">
        <div className="pointer-events-none absolute -end-24 -top-24 h-80 w-80 rounded-full bg-brand/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 start-1/4 h-64 w-64 rounded-full bg-brand/5 blur-3xl" />
        <div className={`pm-up relative mx-auto grid max-w-5xl items-center gap-8 px-4 sm:grid-cols-[1fr_auto] ${tiled ? "py-7 sm:py-12" : "py-12 sm:py-20"}`}>
          <div>
            {pickT(page, "hours") && (
              <span className="mb-4 inline-flex items-center gap-1.5 rounded-full border border-line bg-surface/70 px-3 py-1 text-xs font-semibold text-muted">
                <Icon d={ICON.clock} className="h-3.5 w-3.5 text-brand" />
                {pickT(page, "hours")}
              </span>
            )}
            <h1 className="text-balance text-4xl font-bold leading-[1.15] tracking-tight sm:text-5xl">{pickT(page, "heroTitle") || name}</h1>
            {pickT(page, "heroSubtitle") && <p className="mt-4 max-w-xl text-pretty text-lg text-muted">{pickT(page, "heroSubtitle")}</p>}
            {!tiled && (
            <div className="mt-7 flex flex-wrap gap-3">
              <a href="#menu" className="rounded-full bg-brand px-6 py-3 font-semibold text-white shadow-lg shadow-brand/25 transition hover:brightness-95 active:scale-95">
                {tr("شوف المنيو", "See the menu")}
              </a>
              {wa && (
                <a
                  className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-6 py-3 font-semibold transition hover:border-ink/30 active:scale-95"
                  href={waUrl(hello)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <WaIcon className="h-5 w-5 text-[#25d366]" />
                  {tr("احكينا", "Message us")}
                </a>
              )}
            </div>
            )}
          </div>
          <img src={biz.logo || "/logo.png"} alt="" className="hidden h-48 w-auto rotate-3 drop-shadow-xl transition duration-500 hover:rotate-0 sm:block" />
        </div>
      </section>
      )}

      {atTiles && <MenuTiles tiles={tiles} onOpen={show} />}

      {tile && (
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 pb-4 pt-5">
          <button className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface pe-4 ps-3 text-sm font-semibold transition hover:border-ink/30 active:scale-95" onClick={() => show("")}>
            <Icon d={ICON.back} className="h-4 w-4 ltr:rotate-180" />
            {tr("كل المنيو", "All")}
          </button>
          <h1 className="min-w-0 text-balance text-xl font-bold leading-tight sm:text-2xl">{pickT(tile, "name")}</h1>
        </div>
      )}

      {/* category chips */}
      {cats.length > 1 && (
        <nav id="menu" className="sticky top-14 z-20 scroll-mt-14 border-y border-line/70 bg-bg/90 backdrop-blur-md" aria-label={tr("الأصناف", "Categories")}>
          <div ref={chipsRef} className="pm-chips mx-auto flex max-w-5xl gap-2 overflow-x-auto px-4 py-2.5">
            {cats.map((c) => {
              const on = c.id === active;
              return (
                <a
                  key={c.id}
                  data-cat={c.id}
                  href={`#c-${c.id}`}
                  aria-current={on ? "true" : undefined}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-semibold transition ${
                    on ? "bg-ink text-bg" : "border border-line bg-surface text-muted hover:border-ink/30 hover:text-ink"
                  }`}
                >
                  {pickT(c, "name")}
                  <span className={`num text-xs ${on ? "opacity-70" : "text-faint"}`}>{c.products.length}</span>
                </a>
              );
            })}
          </div>
        </nav>
      )}

      {/* products */}
      <main id={cats.length > 1 ? undefined : "menu"} className="mx-auto max-w-5xl scroll-mt-16 px-4">
        {cats.length === 0 && !atTiles && (
          <div className="py-20 text-center">
            <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-full bg-sunken text-faint">
              <Icon d={ICON.bag} className="h-6 w-6" />
            </div>
            <p className="text-muted">{tr("المنيو عم يتجهّز، ارجع لعنا قريباً.", "The menu is being prepared. Check back soon.")}</p>
          </div>
        )}
        {cats.map((c) => (
          <section key={c.id} id={`c-${c.id}`} className={`scroll-mt-32 ${tile && cats.length === 1 ? "pt-1" : "pt-10"}`}>
            <h2 className={`mb-4 flex items-baseline gap-2 text-2xl font-bold tracking-tight ${tile && cats.length === 1 ? "sr-only" : ""}`}>
              {pickT(c, "name")}
              <span className="text-sm font-semibold text-faint num">{c.products.length}</span>
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
              {c.products.map((p) => {
                const mine = lines.filter((l) => l.p.id === p.id);
                const q = mine.reduce((s, l) => s + l.qty, 0);
                const choices = customisable(p, data);
                const plain = mine[0];
                const cardPrice = amountText(lineAmounts(p, entryOption ? data.groups.flatMap((g) => g.options).filter((o) => o.id === entryOption) : [], 1), lang);
                const desc = pickT(p, "desc");
                const pname = pickT(p, "name");
                return (
                  <article
                    key={p.id}
                    className={`group relative flex gap-3 rounded-2xl border bg-surface p-3 transition duration-200 sm:flex-col sm:hover:-translate-y-0.5 sm:hover:shadow-lg sm:hover:shadow-black/5 ${
                      q > 0 ? "border-brand/60 ring-1 ring-brand/30" : "border-line"
                    }`}
                  >
                    <div className="relative shrink-0">
                      <Thumb p={p} name={pname} className="h-24 w-24 rounded-xl sm:aspect-[16/10] sm:h-auto sm:w-full" />
                      {q > 0 && (
                        <span
                          key={q}
                          className="pm-pop absolute -end-1.5 -top-1.5 grid h-6 min-w-6 place-items-center rounded-full bg-brand px-1.5 text-xs font-bold text-white shadow num"
                        >
                          {q}
                        </span>
                      )}
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col sm:px-1 sm:pb-1">
                      <h3 className="text-[1.05rem] font-bold leading-snug">{pname}</h3>
                      {desc && <p className="mt-1 line-clamp-2 text-sm text-muted">{desc}</p>}
                      {p.allergens && (
                        <p className="mt-1.5 text-xs text-faint">
                          {tr("يحتوي", "Contains")}: {p.allergens}
                        </p>
                      )}
                      <div className="mt-auto flex min-h-10 items-center justify-between gap-2 pt-3">
                        <span className="text-lg font-bold num ltr">{cardPrice}</span>
                        {wa &&
                          (q === 0 || choices || !plain ? (
                            <button
                              className="inline-flex h-9 items-center gap-1 rounded-full bg-ink ps-3 pe-4 text-sm font-semibold text-bg transition hover:bg-brand hover:text-white active:scale-95"
                              onClick={() => (choices ? setMaking({ p }) : put({ productId: p.id, optionIds: [], without: [], qty: 1 }))}
                              aria-label={`${tr("أضف", "Add")} ${pname}`}
                            >
                              <Icon d={ICON.plus} />
                              {tr("أضف", "Add")}
                            </button>
                          ) : (
                            <Stepper qty={plain.qty} onChange={(d) => setQty(plain.key, plain.qty + d)} tr={tr} />
                          ))}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ))}
      </main>

      {/* footer */}
      <footer className="mt-20 border-t border-line bg-surface">
        <div className="mx-auto grid max-w-5xl gap-10 px-4 py-12 sm:grid-cols-3">
          <div>
            <div className="flex items-center gap-2.5">
              <img src={biz.logo || "/logo.png"} alt="" className="h-10 w-auto" />
              <span className="text-lg font-bold">{name}</span>
            </div>
            {pickT(page, "about") && <p className="mt-3 max-w-xs whitespace-pre-line text-sm text-muted">{pickT(page, "about")}</p>}
          </div>
          <div className="grid content-start gap-2.5 text-sm">
            <div className="mb-1 text-xs font-bold uppercase tracking-wider text-faint">{tr("تواصل معنا", "Get in touch")}</div>
            {wa && (
              <FooterLink href={waUrl(hello)} icon={<WaIcon className="h-4 w-4 text-[#25d366]" />} external>
                <span className="num ltr">+{wa}</span>
              </FooterLink>
            )}
            {biz.phone && (
              <FooterLink href={`tel:${biz.phone.replace(/[^\d+]/g, "")}`} icon={<Icon d={ICON.phone} className="h-3.5 w-3.5" />}>
                <span className="num ltr">{biz.phone}</span>
              </FooterLink>
            )}
            {page.instagram && (
              <FooterLink href={page.instagram} icon={<Icon d={ICON.insta} className="h-3.5 w-3.5" />} external>
                Instagram
              </FooterLink>
            )}
            {page.facebook && (
              <FooterLink href={page.facebook} icon={<Icon d={ICON.fb} className="h-3.5 w-3.5" />} external>
                Facebook
              </FooterLink>
            )}
          </div>
          {/* only when there's something to show: no empty "Find us" heading */}
          {(biz.address || pickT(page, "hours") || page.mapUrl) && (
            <div className="grid content-start gap-2.5 text-sm">
              <div className="mb-1 text-xs font-bold uppercase tracking-wider text-faint">{tr("وين نحنا", "Find us")}</div>
              {biz.address && (
                <div className="flex items-start gap-2 text-muted">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-sunken">
                    <Icon d={ICON.pin} className="h-3.5 w-3.5" />
                  </span>
                  <span className="pt-1">{biz.address}</span>
                </div>
              )}
              {pickT(page, "hours") && (
                <div className="flex items-start gap-2 text-muted">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-sunken">
                    <Icon d={ICON.clock} className="h-3.5 w-3.5" />
                  </span>
                  <span className="pt-1">{pickT(page, "hours")}</span>
                </div>
              )}
              {page.mapUrl && (
                <a
                  className="mt-1 inline-flex w-fit items-center gap-1 rounded-full border border-line px-3.5 py-1.5 font-semibold transition hover:border-brand hover:text-brand"
                  href={page.mapUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {tr("افتح على الخريطة", "Open in Maps")} <G n="external" />
                </a>
              )}
            </div>
          )}
        </div>
        {/* room under the copyright so the basket bar never covers it */}
        <div className={`border-t border-line pt-5 text-center text-xs text-faint ${count > 0 && wa ? "pb-28" : "pb-5"}`}>
          © {new Date().getFullYear()} {name}
        </div>
      </footer>

      {making && (
        <ProductSheet
          key={making.line?.key ?? making.p.id}
          p={making.p}
          data={data}
          line={making.line}
          entryOption={entryOption}
          onClose={() => setMaking(null)}
          onSave={(line) => {
            put(line, making.line?.key);
            setMaking(null);
            if (making.line) setOpen(true);
          }}
        />
      )}

      {/* basket bar */}
      {count > 0 && wa && !open && !making && (
        <div className="pm-up fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          <button
            className="mx-auto flex w-full max-w-md items-center justify-between gap-3 rounded-full bg-[#25d366] py-2 pe-5 ps-2 font-semibold text-white shadow-xl shadow-black/20 transition hover:brightness-95 active:scale-[0.98]"
            onClick={() => setOpen(true)}
          >
            <span className="flex items-center gap-2.5">
              <span key={count} className="pm-pop grid h-9 min-w-9 place-items-center rounded-full bg-white/20 px-2 font-bold num">
                {count}
              </span>
              {totalText ? <span className="num ltr">{totalText}</span> : <span>{tr("طلبك", "Your order")}</span>}
            </span>
            <span className="inline-flex items-center gap-1.5">
              {tr("اطلب على واتساب", "Order on WhatsApp")} <WaIcon className="h-5 w-5" />
            </span>
          </button>
        </div>
      )}

      {/* basket sheet */}
      {open && (
        <div
          className="pm-fade fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[2px] sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={tr("طلبك", "Your order")}
          onClick={() => setOpen(false)}
        >
          <div className="pm-up flex max-h-[92vh] w-full max-w-md flex-col rounded-t-3xl bg-surface shadow-2xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto mt-2.5 h-1.5 w-10 rounded-full bg-line sm:hidden" />
            <div className="flex items-center justify-between px-5 pb-2 pt-3 sm:pt-5">
              <h2 className="text-xl font-bold">
                {tr("طلبك", "Your order")} <span className="text-base font-semibold text-faint num">· {count}</span>
              </h2>
              <button
                className="grid h-9 w-9 place-items-center rounded-full text-muted transition hover:bg-sunken hover:text-ink"
                aria-label={tr("إغلاق", "Close")}
                onClick={() => setOpen(false)}
              >
                <Icon d={ICON.close} />
              </button>
            </div>

            <div className="overflow-y-auto px-5 pb-2">
              <div className="divide-y divide-line">
                {lines.map((l) => {
                  const lname = pickT(l.p, "name");
                  return (
                    <div key={l.key} className="flex items-center gap-3 py-2.5">
                      <Thumb p={l.p} name={lname} className="h-12 w-12 shrink-0 rounded-lg [&_span]:text-lg" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">{lname}</div>
                        {detailOf(l) && <div className="text-xs leading-relaxed text-muted">{detailOf(l)}</div>}
                        <div className="flex items-center gap-3 text-sm">
                          {amountText(l.amounts, lang) && <span className="text-muted num ltr">{amountText(l.amounts, lang)}</span>}
                          {customisable(l.p, data) && (
                            <button
                              className="-my-1 py-1 font-semibold text-brand-ink hover:underline"
                              aria-label={`${tr("عدّل", "Change")} ${lname}`}
                              onClick={() => {
                                const line = basket.find((b) => b.key === l.key);
                                if (!line) return;
                                setOpen(false);
                                setMaking({ p: l.p, line: { ...line, optionIds: l.options.map((o) => o.id), without: l.without.map((w) => w.ar) } });
                              }}
                            >
                              {tr("عدّل", "Change")}
                            </button>
                          )}
                        </div>
                      </div>
                      <Stepper qty={l.qty} onChange={(d) => setQty(l.key, l.qty + d)} tr={tr} />
                    </div>
                  );
                })}
              </div>

              {totalText && (
                <div className="mt-2 flex items-center justify-between rounded-xl bg-sunken px-4 py-3 text-lg font-bold">
                  <span>{tr("المجموع", "Total")}</span>
                  <span className="num ltr">{totalText}</span>
                </div>
              )}

              <div className="mt-4 grid gap-2">
                <input
                  className="input"
                  autoComplete="name"
                  placeholder={tr("اسمك (اختياري)", "Your name (optional)")}
                  value={who.name}
                  onChange={(e) => setWho({ ...who, name: e.target.value })}
                />
                <input
                  className="input"
                  autoComplete="street-address"
                  placeholder={tr("العنوان للتوصيل (اختياري)", "Delivery address (optional)")}
                  value={who.address}
                  onChange={(e) => setWho({ ...who, address: e.target.value })}
                />
                <textarea
                  className="input"
                  rows={2}
                  placeholder={tr("ملاحظة (اختياري)", "Note (optional)")}
                  value={who.note}
                  onChange={(e) => setWho({ ...who, note: e.target.value })}
                />
              </div>
            </div>

            <div className="border-t border-line px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
              <a
                className="flex items-center justify-center gap-2 rounded-full bg-[#25d366] px-5 py-3.5 font-semibold text-white shadow-lg shadow-[#25d366]/25 transition hover:brightness-95 active:scale-[0.98]"
                href={waUrl(orderText())}
                target="_blank"
                rel="noreferrer"
              >
                <WaIcon /> {tr("ابعت الطلب على واتساب", "Send the order on WhatsApp")}
              </a>
              <button
                className={`mt-2 w-full rounded-full px-5 py-2 text-sm font-semibold transition ${confirmEmpty ? "bg-bad/10 text-bad" : "text-muted hover:bg-sunken"}`}
                onClick={() => {
                  if (!confirmEmpty) return setConfirmEmpty(true);
                  setBasket([]);
                  setOpen(false);
                }}
              >
                {confirmEmpty ? tr("أكيد؟ اضغط كمان مرة لتفضّي السلة", "Sure? Tap again to empty the basket") : tr("فضّي السلة", "Empty the basket")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
