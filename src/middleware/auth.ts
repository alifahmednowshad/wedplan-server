import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";

import { auth } from "../auth";
import { getCollection, isDbConnected } from "../db";
import { toObjectId } from "../utils";
import type { AuthUser, JwtPayload, Role, UserDoc } from "../types";

const JWT_SECRET: string =
  process.env.JWT_SECRET || "dev-jwt-secret-change-me-in-production";
const JWT_EXPIRES_IN = "7d";

if (!process.env.JWT_SECRET) {
  console.warn(
    "[auth] JWT_SECRET is not set — using a dev placeholder. Set a real secret in .env for production.",
  );
}

/**
 * POST /api/auth/token
 * Exchange a valid Better Auth session (cookie or Authorization header)
 * for a 7-day JWT: { token, user: { id, email, role } }.
 * The client stores the JWT and sends it as `Authorization: Bearer <token>`.
 */
async function issueToken(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!isDbConnected()) {
      res.status(503).json({
        error: "Database unavailable",
        message: "Cannot verify session: the database is not connected.",
      });
      return;
    }

    const session = await auth.api.getSession({ headers: req.headers });
    if (!session || !session.user) {
      res.status(401).json({
        error: "Unauthorized",
        message: "No active session. Sign in first.",
      });
      return;
    }

    const sessionUserId = toObjectId(session.user.id);
    if (!sessionUserId) {
      res.status(401).json({
        error: "Unauthorized",
        message: "Session user not found.",
      });
      return;
    }
    const user = await getCollection<UserDoc>("users").findOne({
      _id: sessionUserId,
    });
    if (!user) {
      res.status(401).json({
        error: "Unauthorized",
        message: "Session user not found.",
      });
      return;
    }
    if (user.isBlocked) {
      res.status(403).json({
        error: "Forbidden",
        message: "This account is blocked.",
      });
      return;
    }

    const payload: JwtPayload = {
      id: user._id ? user._id.toString() : session.user.id,
      email: user.email,
      role: user.role || "customer",
    };
    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });

    res.json({ token, user: payload });
  } catch (err) {
    next(err);
  }
}

/**
 * Verify a JWT from `Authorization: Bearer <token>`.
 * Loads the fresh user document from the database, rejects blocked users
 * with 403, and attaches req.user = { id, email, name, role, ... }.
 */
async function verifyJWT(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) {
      res.status(401).json({
        error: "Unauthorized",
        message: "Missing Authorization: Bearer token.",
      });
      return;
    }

    let payload: JwtPayload;
    try {
      payload = jwt.verify(token, JWT_SECRET) as JwtPayload;
    } catch {
      res.status(401).json({
        error: "Unauthorized",
        message: "Invalid or expired token. Sign in again.",
      });
      return;
    }

    if (!isDbConnected()) {
      res.status(503).json({
        error: "Database unavailable",
        message: "Cannot load user: the database is not connected.",
      });
      return;
    }

    const tokenUserId = toObjectId(payload.id);
    if (!tokenUserId) {
      res.status(401).json({
        error: "Unauthorized",
        message: "User not found.",
      });
      return;
    }
    const user = await getCollection<UserDoc>("users").findOne({
      _id: tokenUserId,
    });
    if (!user) {
      res.status(401).json({
        error: "Unauthorized",
        message: "User not found.",
      });
      return;
    }
    if (user.isBlocked) {
      res.status(403).json({
        error: "Forbidden",
        message: "This account is blocked.",
      });
      return;
    }

    const authUser: AuthUser = {
      id: user._id ? user._id.toString() : payload.id,
      email: user.email,
      name: user.name,
      image: user.image || null,
      role: user.role || "customer",
      businessName: user.businessName || null,
      subscriptionPlan: user.subscriptionPlan || "free",
      subscriptionExpiresAt: user.subscriptionExpiresAt || null,
    };
    req.user = authUser;
    next();
  } catch (err) {
    next(err);
  }
}

/** Allow only the given roles; anything else gets 403. */
function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        error: "Unauthorized",
        message: "Sign in first.",
      });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({
        error: "Forbidden",
        message: `This action requires one of these roles: ${roles.join(", ")}.`,
      });
      return;
    }
    next();
  };
}

export { issueToken, verifyJWT, requireRole };
