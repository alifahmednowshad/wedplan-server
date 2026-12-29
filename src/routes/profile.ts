import express, { type NextFunction, type Request, type Response } from "express";

import { getCollection, isDbConnected } from "../db";
import { verifyJWT } from "../middleware/auth";
import { toObjectId } from "../utils";
import type { UserDoc } from "../types";

const router = express.Router();

// Only these fields may be changed through the profile endpoint.
// role, subscriptionPlan, subscriptionExpiresAt and isBlocked are ignored
// even if the client sends them.
const ALLOWED_FIELDS: readonly ("name" | "image" | "businessName")[] = [
  "name",
  "image",
  "businessName",
];

function requireDb(req: Request, res: Response): boolean {
  if (!isDbConnected()) {
    res.status(503).json({
      error: "Database unavailable",
      message: "The database is not connected.",
    });
    return false;
  }
  return true;
}

function presentUser(user: UserDoc): Record<string, unknown> {
  return {
    _id: user._id ? user._id.toString() : "",
    name: user.name,
    email: user.email,
    image: user.image || null,
    role: user.role || "customer",
    isBlocked: Boolean(user.isBlocked),
    businessName: user.businessName || null,
    subscriptionPlan: user.subscriptionPlan || "free",
    subscriptionExpiresAt: user.subscriptionExpiresAt || null,
    createdAt: user.createdAt,
  };
}

/** GET /api/profile — the signed-in user's profile. */
router.get("/", verifyJWT, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized", message: "Sign in first." });
      return;
    }
    const userObjectId = toObjectId(req.user.id);
    if (!userObjectId) {
      res.status(404).json({ error: "Not found", message: "User not found." });
      return;
    }
    const user = await getCollection<UserDoc>("users").findOne({
      _id: userObjectId,
    });
    if (!user) {
      res.status(404).json({ error: "Not found", message: "User not found." });
      return;
    }
    res.json({ user: presentUser(user) });
  } catch (err) {
    next(err);
  }
});

/** PUT /api/profile — update name, image and/or businessName only. */
router.put("/", verifyJWT, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized", message: "Sign in first." });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updates: Partial<UserDoc> = {};
    for (const field of ALLOWED_FIELDS) {
      const value = body[field] as string | null | undefined;
      if (value === undefined) continue;
      if (value !== null && typeof value !== "string") {
        res.status(400).json({
          error: "Validation error",
          message: `${field} must be a string.`,
        });
        return;
      }
      if (field === "name" && (!value || !value.trim())) {
        res.status(400).json({
          error: "Validation error",
          message: "name must be a non-empty string.",
        });
        return;
      }
      // `name` is never null here (rejected above); image/businessName may be null.
      if (field === "name") {
        updates.name = (value as string).trim();
      } else if (field === "image") {
        updates.image = value === null ? null : (value as string).trim();
      } else {
        updates.businessName = value === null ? null : (value as string).trim();
      }
    }
    if (Object.keys(updates).length === 0) {
      res.status(400).json({
        error: "Validation error",
        message: "Nothing to update. Only name, image and businessName can be changed.",
      });
      return;
    }
    updates.updatedAt = new Date();
    const userObjectId = toObjectId(req.user.id);
    if (!userObjectId) {
      res.status(404).json({ error: "Not found", message: "User not found." });
      return;
    }
    await getCollection<UserDoc>("users").updateOne(
      { _id: userObjectId },
      { $set: updates },
    );
    const user = await getCollection<UserDoc>("users").findOne({
      _id: userObjectId,
    });
    if (!user) {
      res.status(404).json({ error: "Not found", message: "User not found." });
      return;
    }
    res.json({ user: presentUser(user) });
  } catch (err) {
    next(err);
  }
});

export default router;
