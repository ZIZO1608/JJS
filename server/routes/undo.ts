import { eq } from "drizzle-orm";
import { Router, type NextFunction, type Request, type Response } from "express";
import { db } from "../db/client.js";
import { undoSteps } from "../db/schema.js";
import { writeAudit } from "../lib/audit.js";
import { applyStep, nextStep, stepLabel } from "../lib/undo.js";
import { h, HttpError } from "../lib/util.js";

export const undoRouter = Router();

/** Only the admin: undo puts whole rows back, which no other role is trusted to do. */
const requireAdmin = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new HttpError(401, "not_logged_in", "Please log in."));
  if (req.user.role.systemKey !== "admin") return next(new HttpError(403, "forbidden", "Only the admin can undo changes."));
  next();
};

const state = (userId: string) => {
  const u = nextStep(db, userId, "undo");
  const r = nextStep(db, userId, "redo");
  return { canUndo: !!u, canRedo: !!r, undoLabel: u ? stepLabel(u) : null, redoLabel: r ? stepLabel(r) : null };
};

undoRouter.get(
  "/state",
  requireAdmin,
  h((req, res) => res.json(state(req.user!.id))),
);

for (const kind of ["undo", "redo"] as const) {
  undoRouter.post(
    `/${kind}`,
    requireAdmin,
    h((req, res) => {
      const userId = req.user!.id;
      const step = nextStep(db, userId, kind);
      if (!step) throw new HttpError(409, kind === "undo" ? "nothing_to_undo" : "nothing_to_redo", `Nothing to ${kind}.`);
      const label = stepLabel(step);
      let result;
      try {
        result = db.transaction((tx) => {
          const r = applyStep(tx, step, kind);
          // logged under its own entity name, so it is never recorded as a step of its own
          if (r.ok) writeAudit(tx, { userId, action: "edit", entity: `${kind}.${step.entity}`, entityId: step.entityId, after: { step: label.en } });
          return r;
        });
      } catch (e) {
        // a row that is now in use cannot be hidden again: forget the step so the next one can go ahead
        if (e instanceof HttpError && e.code === "in_use") {
          db.delete(undoSteps).where(eq(undoSteps.id, step.id)).run();
          throw new HttpError(409, "in_use", `Can't ${kind} this safely: ${e.message}`, { label, ...state(userId) });
        }
        throw e;
      }
      if (!result.ok)
        throw new HttpError(409, result.reason === "changed" ? "changed_since" : "gone", `This was changed since, so it can't be ${kind === "undo" ? "undone" : "redone"} safely.`, { label, ...state(userId) });
      res.json({ ok: true, label, entity: step.entity, entityId: step.entityId, ...state(userId) });
    }),
  );
}
