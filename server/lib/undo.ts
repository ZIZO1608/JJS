/* eslint-disable @typescript-eslint/no-explicit-any */
import { and, asc, count, desc, eq, getTableColumns, gte, isNull, lte, notInArray } from "drizzle-orm";
import type { DB, Tx } from "../db/client.js";
import {
  assets,
  categories,
  clientMoves,
  clients,
  clientTiers,
  discountRules,
  employees,
  items,
  lookups,
  optionGroupLinks,
  optionGroups,
  options,
  orders,
  paymentMethods,
  priceLists,
  products,
  purchases,
  recurringExpenses,
  roles,
  salesCalls,
  stockMoves,
  subscriptionPlans,
  suppliers,
  taxes,
  undoSteps,
  users,
} from "../db/schema.js";
import { HttpError, newId, nowIso } from "./util.js";

/**
 * Admin undo / redo covers only "master data": tables whose rows stand alone.
 * Money, orders, stock moves, days, payroll, users, roles and settings are left out on purpose:
 * their effects ripple into ledgers and balances, and putting one row back would not undo those.
 */
const TABLES: Record<string, any> = {
  product: products,
  category: categories,
  option_group: optionGroups,
  option: options,
  client: clients,
  client_tier: clientTiers,
  price_list: priceLists,
  subscription_plan: subscriptionPlans,
  supplier: suppliers,
  item: items,
  employee: employees,
  tax: taxes,
  payment_method: paymentMethods,
  asset: assets,
  recurring_expense: recurringExpenses,
  sales_call: salesCalls,
  discount_rule: discountRules,
  lookup: lookups,
};

export const ENTITY_LABEL: Record<string, { ar: string; en: string }> = {
  product: { ar: "منتج", en: "product" },
  category: { ar: "تصنيف", en: "category" },
  option_group: { ar: "مجموعة إضافات", en: "option group" },
  option: { ar: "إضافة", en: "option" },
  client: { ar: "زبون", en: "client" },
  client_tier: { ar: "فئة زبائن", en: "client tier" },
  price_list: { ar: "قائمة أسعار", en: "price list" },
  subscription_plan: { ar: "خطة اشتراك", en: "subscription plan" },
  supplier: { ar: "مورّد", en: "supplier" },
  item: { ar: "مادة", en: "item" },
  employee: { ar: "موظف", en: "employee" },
  tax: { ar: "ضريبة", en: "tax" },
  payment_method: { ar: "طريقة دفع", en: "payment method" },
  asset: { ar: "أصل ثابت", en: "asset" },
  recurring_expense: { ar: "مصروف متكرر", en: "recurring expense" },
  sales_call: { ar: "اتصال مبيعات", en: "sales call" },
  discount_rule: { ar: "قاعدة خصم", en: "discount rule" },
  lookup: { ar: "عنصر قائمة", en: "list item" },
};

const ACTION_LABEL: Record<string, { ar: string; en: string }> = {
  create: { ar: "إضافة", en: "Add" },
  edit: { ar: "تعديل", en: "Edit" },
  delete: { ar: "حذف", en: "Delete" },
};

const KEEP_STEPS = 200;

/** "lookup.unit" and the other list types all live in the one lookups table. */
const tableKey = (entity: string) => (entity.startsWith("lookup.") ? "lookup" : entity);
const tableFor = (entity: string) => TABLES[tableKey(entity)];

const isFullRow = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && "id" in v && "updatedAt" in v;

const isAdmin = (tx: DB | Tx, userId: string) =>
  tx.select({ k: roles.systemKey }).from(users).innerJoin(roles, eq(users.roleId, roles.id)).where(eq(users.id, userId)).get()?.k === "admin";

/** Called by writeAudit, inside the change's own transaction, so the step and the change are saved together. */
export function recordUndoStep(
  tx: DB | Tx,
  entry: { userId: string | null; action: string; entity: string; entityId?: string | null; before?: unknown; rowBefore?: unknown },
) {
  if (!entry.userId || !entry.entityId) return;
  if (entry.action !== "create" && entry.action !== "edit" && entry.action !== "delete") return;
  const t = tableFor(entry.entity);
  if (!t) return;
  let before: Record<string, unknown> | null = null;
  if (entry.action !== "create") {
    const b = entry.rowBefore ?? entry.before;
    // a partial "before" (just the fields shown in the log) cannot be written back safely
    if (!isFullRow(b)) return;
    before = b;
  }
  if (!isAdmin(tx, entry.userId)) return;
  const after = tx.select().from(t).where(eq(t.id, entry.entityId)).get();
  if (!after) return;
  // a new change makes the steps that were undone impossible to redo
  tx.delete(undoSteps).where(and(eq(undoSteps.userId, entry.userId), eq(undoSteps.state, "undone"))).run();
  tx.insert(undoSteps)
    .values({
      id: newId(),
      userId: entry.userId,
      entity: entry.entity,
      entityId: entry.entityId,
      action: entry.action,
      beforeJson: before ? JSON.stringify(before) : null,
      afterJson: JSON.stringify(after),
      state: "done",
    })
    .run();
  const keep = tx.select({ id: undoSteps.id }).from(undoSteps).where(eq(undoSteps.userId, entry.userId)).orderBy(desc(undoSteps.createdAt), desc(undoSteps.id)).limit(KEEP_STEPS).all();
  if (keep.length === KEEP_STEPS)
    tx.delete(undoSteps).where(and(eq(undoSteps.userId, entry.userId), notInArray(undoSteps.id, keep.map((k) => k.id)))).run();
}

type Step = typeof undoSteps.$inferSelect;

/** Newest done step (for undo) or the most recently undone one (for redo): ids are time-ordered UUID v7. */
export function nextStep(tx: DB | Tx, userId: string, kind: "undo" | "redo"): Step | undefined {
  return tx
    .select()
    .from(undoSteps)
    .where(and(eq(undoSteps.userId, userId), eq(undoSteps.state, kind === "undo" ? "done" : "undone")))
    .orderBy(kind === "undo" ? desc(undoSteps.id) : asc(undoSteps.id))
    .get();
}

const parseRow = (json: string | null) => (json ? (JSON.parse(json) as Record<string, any>) : null);

export function stepLabel(step: Step) {
  const row = parseRow(step.afterJson) ?? parseRow(step.beforeJson) ?? {};
  const ent = ENTITY_LABEL[tableKey(step.entity)] ?? { ar: step.entity, en: step.entity };
  const act = ACTION_LABEL[step.action] ?? { ar: step.action, en: step.action };
  const nameAr = row.nameAr ?? row.name ?? row.prospectName ?? "";
  const nameEn = row.nameEn ?? row.name ?? row.prospectName ?? "";
  return {
    ar: `${act.ar} ${ent.ar}${nameAr ? `: ${nameAr}` : ""}`,
    en: `${act.en} ${ent.en}${nameEn ? `: ${nameEn}` : ""}`,
  };
}

const n = (q: { n: number } | undefined) => q?.n ?? 0;

/**
 * Checks before a step hides a row again (undoing an add, redoing a delete):
 * the same rules as the delete buttons, plus "no money or stock hangs on it yet".
 */
function assertCanRemove(tx: DB | Tx, entity: string, id: string) {
  const inUse = (what: number, msg: string) => {
    if (what) throw new HttpError(409, "in_use", msg);
  };
  switch (tableKey(entity)) {
    case "category":
      return inUse(n(tx.select({ n: count() }).from(products).where(and(eq(products.categoryId, id), isNull(products.deletedAt))).get()), "This category has products now.");
    case "client_tier":
      return inUse(n(tx.select({ n: count() }).from(clients).where(and(eq(clients.tierId, id), isNull(clients.deletedAt))).get()), "Clients are in this tier now.");
    case "price_list":
      return inUse(n(tx.select({ n: count() }).from(clients).where(and(eq(clients.priceListId, id), isNull(clients.deletedAt))).get()), "Clients use this price list now.");
    case "client":
      inUse(n(tx.select({ n: count() }).from(orders).where(eq(orders.clientId, id)).get()), "This client has orders now.");
      return inUse(n(tx.select({ n: count() }).from(clientMoves).where(eq(clientMoves.clientId, id)).get()), "This client has money on their account.");
    case "supplier":
      return inUse(n(tx.select({ n: count() }).from(purchases).where(eq(purchases.supplierId, id)).get()), "This supplier has purchases now.");
    case "item":
      return inUse(n(tx.select({ n: count() }).from(stockMoves).where(eq(stockMoves.itemId, id)).get()), "This item has stock moves now.");
    case "payment_method":
    case "tax":
      return;
  }
}

/** Write a whole saved row back (all columns but id and createdAt), as a fresh change the cloud copy will pick up. */
function writeBack(tx: DB | Tx, t: any, id: string, row: Record<string, any>) {
  const cols = getTableColumns(t);
  const set: Record<string, unknown> = {};
  for (const k of Object.keys(cols)) if (k !== "id" && k !== "createdAt" && k in row) set[k] = row[k];
  set.updatedAt = nowIso();
  set.syncedAt = null;
  tx.update(t).set(set).where(eq(t.id, id)).run();
}

/** Rows that change together with the main one but have no step of their own. */
function afterApply(tx: DB | Tx, entity: string, row: Record<string, any>, previous: Record<string, any>) {
  if (entity === "product") {
    // the product's stock item follows its name and on/off state (deleting a product switched it off)
    tx.update(items)
      .set({ nameAr: row.nameAr, nameEn: row.nameEn, active: !row.deletedAt && !!row.active, updatedAt: nowIso(), syncedAt: null })
      .where(eq(items.productId, row.id))
      .run();
  }
  if (entity === "option_group" && previous.deletedAt && !row.deletedAt) {
    // deleting a group also removed its options and links a moment earlier, in the same request: bring those back too
    const to = previous.deletedAt as string;
    const from = new Date(new Date(to).getTime() - 5000).toISOString();
    const window = (c: any) => and(gte(c, from), lte(c, to));
    tx.update(options).set({ deletedAt: null, updatedAt: nowIso(), syncedAt: null }).where(and(eq(options.groupId, row.id), window(options.deletedAt))).run();
    tx.update(optionGroupLinks).set({ deletedAt: null, updatedAt: nowIso(), syncedAt: null }).where(and(eq(optionGroupLinks.groupId, row.id), window(optionGroupLinks.deletedAt))).run();
  }
}

export type ApplyResult = { ok: true; step: Step } | { ok: false; step: Step; reason: "changed" | "gone" };

/**
 * Undo or redo one step. Refuses (and forgets the step) when someone changed the row since,
 * so an older state never overwrites newer work.
 */
export function applyStep(tx: Tx, step: Step, kind: "undo" | "redo"): ApplyResult {
  const t = tableFor(step.entity);
  const current = t ? (tx.select().from(t).where(eq(t.id, step.entityId)).get() as Record<string, any> | undefined) : undefined;
  if (!t || !current) {
    tx.delete(undoSteps).where(eq(undoSteps.id, step.id)).run();
    return { ok: false, step, reason: "gone" };
  }
  const before = parseRow(step.beforeJson);
  const after = parseRow(step.afterJson)!;
  const expected = kind === "undo" ? after : before;
  if (!expected || expected.updatedAt !== current.updatedAt) {
    tx.delete(undoSteps).where(eq(undoSteps.id, step.id)).run();
    return { ok: false, step, reason: "changed" };
  }
  // undoing an add hides the row; otherwise put back the saved state
  const target = kind === "undo" ? (before ?? { ...current, deletedAt: nowIso() }) : after;
  if (target.deletedAt && !current.deletedAt) assertCanRemove(tx, step.entity, step.entityId);
  writeBack(tx, t, step.entityId, target);
  const fresh = tx.select().from(t).where(eq(t.id, step.entityId)).get() as Record<string, any>;
  afterApply(tx, tableKey(step.entity), fresh, current);
  // keep the stored side in step with the row's new updatedAt, so the opposite move can check it later
  tx.update(undoSteps)
    .set(kind === "undo" ? { state: "undone", beforeJson: JSON.stringify(fresh) } : { state: "done", afterJson: JSON.stringify(fresh) })
    .where(eq(undoSteps.id, step.id))
    .run();
  return { ok: true, step };
}
