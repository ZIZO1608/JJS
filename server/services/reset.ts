import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { RESET_WIPE } from "../../shared/resetTables.js";
import { db, sqlite } from "../db/client.js";
import { BACKUP_DIR, DATA_DIR } from "../env.js";
import { writeAudit } from "../lib/audit.js";
import { nowIso } from "../lib/util.js";
import { createBackup } from "./backup.js";

/**
 * A one-time reset on a chosen date: a checked backup first, then the test data is emptied.
 * The schedule is a file next to the database, not a setting: otherwise restoring a backup made
 * before the reset would bring the schedule back with it and wipe the restored data again.
 */
export interface ResetState {
  status: "none" | "scheduled" | "done" | "missed";
  /** The day chosen (shop time), and that midnight as an instant. */
  date?: string;
  at?: string;
  userId?: string | null;
  doneAt?: string;
  backup?: string;
  lastError?: string;
}

const FILE = path.join(DATA_DIR, "reset.json");
/** Later than this it no longer runs by itself: real sales may have started. */
const MAX_LATE_MS = 12 * 60 * 60 * 1000;
const TICK_MS = 5000;
const RETRY_MS = 10 * 60 * 1000;

export function resetState(): ResetState {
  if (!fs.existsSync(FILE)) return { status: "none" };
  try {
    return JSON.parse(fs.readFileSync(FILE, "utf8")) as ResetState;
  } catch (e) {
    console.error("[reset] unreadable schedule, ignored", e);
    return { status: "none" };
  }
}

export function saveResetState(s: ResetState) {
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(s));
  fs.renameSync(FILE + ".tmp", FILE);
}

const countIn = (d: Database.Database, table: string) => (d.prepare(`select count(*) as n from "${table}"`).get() as { n: number }).n;

/** What the reset would remove right now. */
export const resetPreview = () =>
  Object.fromEntries((["orders", "clients", "payments", "purchases", "expenses", "stock_moves", "box_moves"] as const).map((t) => [t, countIn(sqlite, t)]));

/** The backup must open, be healthy and hold the same records, or nothing is deleted. */
function checkBackup(name: string) {
  const copy = new Database(path.join(BACKUP_DIR, name), { readonly: true });
  try {
    if (copy.pragma("quick_check", { simple: true }) !== "ok") throw new Error("the backup file is damaged");
    for (const t of RESET_WIPE) if (countIn(copy, t) !== countIn(sqlite, t)) throw new Error(`the backup is missing records (${t})`);
  } finally {
    copy.close();
  }
}

function wipe(userId: string | null, backup: string) {
  db.transaction((tx) => {
    // Checked once at the end, so the order of the tables does not matter; a leftover link cancels everything.
    sqlite.pragma("defer_foreign_keys = ON");
    sqlite.prepare("delete from push_subscriptions where client_id is not null").run();
    for (const t of RESET_WIPE) sqlite.prepare(`delete from "${t}"`).run();
    const now = nowIso();
    sqlite.prepare("update suppliers set opening_paid_usd = 0, updated_at = ?, synced_at = null where opening_paid_usd <> 0").run(now);
    // this month's rent and the like were deleted with the expenses: let them be created again
    sqlite.prepare("update recurring_expenses set last_month = null, updated_at = ?, synced_at = null where last_month is not null").run(now);
    writeAudit(tx, { userId, action: "delete", entity: "system.reset", after: { backup } });
  });
}

let running = false;
let notBefore = 0;

/** The log entry the reset writes with the deletion itself: proof it ran, even if reset.json could not be updated. */
const ranSince = (at: string) =>
  sqlite.prepare("select created_at, after_json from audit_log where entity = 'system.reset' and action = 'delete' and created_at >= ? limit 1").get(at) as { created_at: string; after_json: string } | undefined;

/** Runs the reset when its time has come. Returns true when it did. */
export async function runResetIfDue(): Promise<boolean> {
  const s = resetState();
  if (running || Date.now() < notBefore || s.status !== "scheduled" || !s.at) return false;
  const late = Date.now() - Date.parse(s.at);
  if (!(late >= 0)) return false;
  const ran = ranSince(s.at);
  if (ran) {
    saveResetState({ status: "done", date: s.date, at: s.at, userId: s.userId, doneAt: ran.created_at, backup: (JSON.parse(ran.after_json) as { backup: string }).backup });
    return false;
  }
  if (late > MAX_LATE_MS) {
    saveResetState({ ...s, status: "missed" });
    console.error("[reset] more than 12 hours late: not run");
    return false;
  }
  running = true;
  let unused: string | null = null;
  try {
    const { name } = await createBackup("before-reset");
    unused = name;
    checkBackup(name);
    // cancelled while the backup was being written
    const latest = resetState();
    if (latest.status !== "scheduled" || latest.at !== s.at) return false;
    wipe(s.userId ?? null, name);
    unused = null; // from here on this file is the only copy of the old data
    saveResetState({ status: "done", date: s.date, at: s.at, userId: s.userId, doneAt: nowIso(), backup: name });
    console.log(`[reset] done, the old data is in ${name}`);
    return true;
  } catch (e) {
    const lastError = e instanceof Error ? e.message : String(e);
    console.error("[reset] failed, nothing was deleted", e);
    notBefore = Date.now() + RETRY_MS;
    if (resetState().status === "scheduled" && lastError !== s.lastError) saveResetState({ ...s, lastError });
    return false;
  } finally {
    if (unused) fs.rmSync(path.join(BACKUP_DIR, unused), { force: true });
    running = false;
  }
}

export const startResetScheduler = () => setInterval(() => void runResetIfDue(), TICK_MS);
