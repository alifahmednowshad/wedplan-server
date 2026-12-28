const jwt = require("jsonwebtoken");

const { auth } = require("../auth");
const { getCollection, isDbConnected } = require("../db");
const { toObjectId } = require("../utils");

const JWT_SECRET = process.env.JWT_SECRET || "dev-jwt-secret-change-me-in-production";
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
async function issueToken(req, res, next) {
  try {
    if (!isDbConnected()) {
      return res.status(503).json({
        error: "Database unavailable",
        message: "Cannot verify session: the database is not connected.",
      });
    }

    const session = await auth.api.getSession({ headers: req.headers });
    if (!session || !session.user) {
      return res.status(401).json({
        error: "Unauthorized",
        message: "No active session. Sign in first.",
      });
    }

    const user = await getCollection("users").findOne({
      _id: toObjectId(session.user.id),
    });
    if (!user) {
      return res.status(401).json({
        error: "Unauthorized",
        message: "Session user not found.",
      });
    }
    if (user.isBlocked) {
      return res.status(403).json({
        error: "Forbidden",
        message: "This account is blocked.",
      });
    }

    const payload = {
      id: user._id.toString(),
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
async function verifyJWT(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) {
      return res.status(401).json({
        error: "Unauthorized",
        message: "Missing Authorization: Bearer token.",
      });
    }

    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET);
    } catch (err) {
      return res.status(401).json({
        error: "Unauthorized",
        message: "Invalid or expired token. Sign in again.",
      });
    }

    if (!isDbConnected()) {
      return res.status(503).json({
        error: "Database unavailable",
        message: "Cannot load user: the database is not connected.",
      });
    }

    const user = await getCollection("users").findOne({
      _id: toObjectId(payload.id),
    });
    if (!user) {
      return res.status(401).json({
        error: "Unauthorized",
        message: "User not found.",
      });
    }
    if (user.isBlocked) {
      return res.status(403).json({
        error: "Forbidden",
        message: "This account is blocked.",
      });
    }

    req.user = {
      id: user._id.toString(),
      email: user.email,
      name: user.name,
      image: user.image || null,
      role: user.role || "customer",
      businessName: user.businessName || null,
      subscriptionPlan: user.subscriptionPlan || "free",
      subscriptionExpiresAt: user.subscriptionExpiresAt || null,
    };
    next();
  } catch (err) {
    next(err);
  }
}

/** Allow only the given roles; anything else gets 403. */
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        error: "Unauthorized",
        message: "Sign in first.",
      });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        error: "Forbidden",
        message: `This action requires one of these roles: ${roles.join(", ")}.`,
      });
    }
    next();
  };
}

module.exports = { issueToken, verifyJWT, requireRole };
