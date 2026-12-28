const express = require("express");

const { getCollection, isDbConnected } = require("../db");
const { verifyJWT } = require("../middleware/auth");
const { toObjectId } = require("../utils");

const router = express.Router();

// Only these fields may be changed through the profile endpoint.
// role, subscriptionPlan, subscriptionExpiresAt and isBlocked are ignored
// even if the client sends them.
const ALLOWED_FIELDS = ["name", "image", "businessName"];

function requireDb(req, res) {
  if (!isDbConnected()) {
    res.status(503).json({
      error: "Database unavailable",
      message: "The database is not connected.",
    });
    return false;
  }
  return true;
}

function presentUser(user) {
  return {
    _id: user._id.toString(),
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
router.get("/", verifyJWT, async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const user = await getCollection("users").findOne({
      _id: toObjectId(req.user.id),
    });
    if (!user) {
      return res.status(404).json({ error: "Not found", message: "User not found." });
    }
    res.json({ user: presentUser(user) });
  } catch (err) {
    next(err);
  }
});

/** PUT /api/profile — update name, image and/or businessName only. */
router.put("/", verifyJWT, async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const updates = {};
    for (const field of ALLOWED_FIELDS) {
      const value = req.body ? req.body[field] : undefined;
      if (value === undefined) continue;
      if (value !== null && typeof value !== "string") {
        return res.status(400).json({
          error: "Validation error",
          message: `${field} must be a string.`,
        });
      }
      if (field === "name" && (!value || !value.trim())) {
        return res.status(400).json({
          error: "Validation error",
          message: "name must be a non-empty string.",
        });
      }
      updates[field] = value === null ? null : value.trim();
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        error: "Validation error",
        message: "Nothing to update. Only name, image and businessName can be changed.",
      });
    }
    updates.updatedAt = new Date();
    await getCollection("users").updateOne(
      { _id: toObjectId(req.user.id) },
      { $set: updates },
    );
    const user = await getCollection("users").findOne({
      _id: toObjectId(req.user.id),
    });
    res.json({ user: presentUser(user) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
