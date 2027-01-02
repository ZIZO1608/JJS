/**
 * Salaries are paid for a month ("2027-01") or for a week, named by its payday: the Saturday the
 * week is settled on ("2027-01-02" settles the seven days before it, Saturday to Friday).
 */
const p2 = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const noon = (date: string) => new Date(`${date}T12:00:00`);
const plusDays = (date: string, days: number) => {
  const d = noon(date);
  d.setDate(d.getDate() + days);
  return iso(d);
};
const SATURDAY = 6;

export type PayEvery = "week" | "month";

/** The latest payday up to this date (the date itself on a Saturday). */
export const lastPayday = (date: string) => plusDays(date, -((noon(date).getDay() - SATURDAY + 7) % 7));
export const nextPayday = (payday: string, weeks = 1) => plusDays(payday, weeks * 7);
export const isPayPeriod = (key: string) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(key) ? true : /^\d{4}-\d{2}-\d{2}$/.test(key) && iso(noon(key)) === key && noon(key).getDay() === SATURDAY);
export const periodEvery = (key: string): PayEvery => (key.length === 7 ? "month" : "week");

/** First and last day a period covers. */
export function periodRange(key: string): { from: string; to: string } {
  if (periodEvery(key) === "week") return { from: plusDays(key, -7), to: plusDays(key, -1) };
  const [y, m] = key.split("-").map(Number) as [number, number];
  return { from: `${key}-01`, to: iso(new Date(y, m, 0, 12)) };
}
