import { useMemo } from "react";
import type { LookupItem } from "../../components/LookupSelect";
import { useI18n } from "../../lib/i18n";
import type { Catalog, Named } from "../../lib/types";
import { useData } from "../../lib/useData";
import type { Names } from "./offerModel";

/** Menu, client tags and tiers: what the offer editor picks from and what the sentences name. */
export function useOfferNames() {
  const { pick } = useI18n();
  const catalog = useData<Catalog>("/menu/catalog");
  const tags = useData<{ items: LookupItem[] }>("/lookups?type=client_tag");
  const tiers = useData<{ rows: Named[] }>("/clients/tiers");
  const names = useMemo<Names>(() => {
    const map = (rows: Named[] | undefined) => new Map((rows ?? []).map((x) => [x.id, pick(x)]));
    const p = map(catalog.data?.products);
    const c = map(catalog.data?.categories);
    const t = map(tags.data?.items);
    const r = map(tiers.data?.rows);
    return { product: (id) => p.get(id), category: (id) => c.get(id), tag: (id) => t.get(id), tier: (id) => r.get(id) };
  }, [catalog.data, tags.data, tiers.data, pick]);
  return {
    names,
    products: catalog.data?.products ?? [],
    categories: catalog.data?.categories ?? [],
    tags: tags.data?.items.filter((x) => x.active) ?? [],
    tiers: tiers.data?.rows ?? [],
    catalogError: catalog.error,
    catalogLoading: !catalog.data && !catalog.error,
  };
}
