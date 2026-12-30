import fs from "node:fs";
import path from "node:path";
import { sqlite } from "../db/client.js";
import { BACKUP_DIR, BACKUPS_TO_KEEP } from "../env.js";

export interface BackupFile {
  name: string;
  sizeBytes: number;
  createdAt: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const stamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

export function listBackups(): BackupFile[] {
  return fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.startsWith("jjs-") && f.endsWith(".db"))
    .map((name) => {
      const st = fs.statSync(path.join(BACKUP_DIR, name));
      return { name, sizeBytes: st.size, createdAt: st.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The copy made before a reset is the only one with the old year in it: it is never cleaned up. */
const isKept = (b: BackupFile) => b.name.endsWith("-before-reset.db");

function prune() {
  for (const old of listBackups().filter((b) => !isKept(b)).slice(BACKUPS_TO_KEEP)) fs.rmSync(path.join(BACKUP_DIR, old.name), { force: true });
}

/** Online backup of the live database (safe while the app is running). */
export async function createBackup(tag = ""): Promise<BackupFile> {
  const name = `jjs-${stamp(new Date())}${tag && `-${tag}`}.db`;
  try {
    await sqlite.backup(path.join(BACKUP_DIR, name));
  } catch (e) {
    // a half-written file must not look like a good backup
    fs.rmSync(path.join(BACKUP_DIR, name), { force: true });
    throw e;
  }
  prune();
  const st = fs.statSync(path.join(BACKUP_DIR, name));
  return { name, sizeBytes: st.size, createdAt: st.mtime.toISOString() };
}

const hasBackupToday = () => {
  const today = new Date().toDateString();
  return listBackups().some((b) => new Date(b.createdAt).toDateString() === today);
};

/** One automatic backup per day: checked at start and every hour. */
export function startBackupScheduler() {
  const tick = () => {
    if (!hasBackupToday()) createBackup().catch((e) => console.error("[backup] failed", e));
  };
  tick();
  return setInterval(tick, 60 * 60 * 1000);
}
