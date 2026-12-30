import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { db } from "../db/client.js";
import { writeAudit } from "../lib/audit.js";
import { addMonths, localDate } from "../lib/biz.js";
import { h, HttpError, parse } from "../lib/util.js";
import { resetPreview, resetState, saveResetState } from "../services/reset.js";

/** The one-time reset: only the admin sees it, sets it or cancels it. */
export const resetRouter = Router();

resetRouter.use((req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new HttpError(401, "not_logged_in", "Please log in."));
  if (req.user.role.systemKey !== "admin") return next(new HttpError(403, "forbidden", "Only the admin can do this."));
  next();
});

const answer = () => {
  const { userId: _userId, ...state } = resetState();
  return { ...state, today: localDate(), counts: resetPreview() };
};

resetRouter.get("/", h((_req, res) => res.json(answer())));

resetRouter.post(
  "/",
  h((req, res) => {
    const { date } = parse(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), confirm: z.literal("RESET") }), req.body);
    const at = new Date(`${date}T00:00:00`);
    if (Number.isNaN(at.getTime()) || localDate(at) !== date) throw new HttpError(400, "bad_date", "That date does not exist.");
    if (date <= localDate() || date > addMonths(localDate(), 12)) throw new HttpError(400, "bad_date", "Choose a day after today, within a year.");
    saveResetState({ status: "scheduled", date, at: at.toISOString(), userId: req.user!.id });
    writeAudit(db, { userId: req.user!.id, action: "edit", entity: "system.reset", after: { date } });
    res.status(201).json(answer());
  }),
);

resetRouter.post(
  "/cancel",
  h((req, res) => {
    const before = resetState();
    if (before.status !== "scheduled") throw new HttpError(409, "not_scheduled", "No reset is scheduled.");
    saveResetState({ status: "none" });
    writeAudit(db, { userId: req.user!.id, action: "edit", entity: "system.reset", before: { date: before.date }, after: { cancelled: true } });
    res.json(answer());
  }),
);
