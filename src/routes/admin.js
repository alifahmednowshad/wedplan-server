const express = require("express");

const { getCollection, isDbConnected } = require("../db");
const { verifyJWT, requireRole } = require("../middleware/auth");
const { toObjectId, escapeRegex, parseLimit } = require("../utils");

const router = express.Router();

// Every admin route requires a signed-in admin.
router.use(verifyJWT, requireRole("admin"));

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

function presentService(service) {
  return {
    _id: service._id.toString(),
    serviceName: service.serviceName,
    category: service.category,
    description: service.description || "",
    price: service.price,
    location: service.location,
    images: service.images || [],
    status: service.status,
    isActive: service.isActive,
    vendorId: service.vendorId,
    createdAt: service.createdAt,
    updatedAt: service.updatedAt,
  };
}

function presentTransaction(tx) {
  return {
    _id: tx._id.toString(),
    vendorId: tx.vendorId,
    plan: tx.plan,
    amount: tx.amount,
    currency: tx.currency,
    stripeSessionId: tx.stripeSessionId,
    stripeSubscriptionId: tx.stripeSubscriptionId || null,
    status: tx.status,
    createdAt: tx.createdAt,
  };
}

/** GET /api/admin/stats — dashboard totals. */
router.get("/stats", async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const users = getCollection("users");
    const services = getCollection("services");
    const transactions = getCollection("transactions");

    const [
      totalUsers,
      totalVendors,
      totalCustomers,
      totalServices,
      pendingServices,
      totalTransactions,
    ] = await Promise.all([
      users.countDocuments({}),
      users.countDocuments({ role: "vendor" }),
      users.countDocuments({ role: "customer" }),
      services.countDocuments({}),
      services.countDocuments({ status: "pending" }),
      transactions.countDocuments({}),
    ]);

    const revenue = await transactions
      .aggregate([
        { $match: { status: "completed" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray();

    res.json({
      totalUsers,
      totalVendors,
      totalCustomers,
      totalServices,
      pendingServices,
      totalTransactions,
      totalRevenueCents: revenue[0] ? revenue[0].total : 0,
    });
  } catch (err) {
    next(err);
  }
});

/** GET /api/admin/users — search by name/email, filter by role. */
router.get("/users", async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const { search, role } = req.query;
    const limit = parseLimit(req.query.limit, 50, 100);
    const filter = {};
    if (search) {
      const rx = { $regex: escapeRegex(search), $options: "i" };
      filter.$or = [{ name: rx }, { email: rx }];
    }
    if (role) filter.role = role;
    const users = await getCollection("users")
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
    const total = await getCollection("users").countDocuments(filter);
    res.json({ users: users.map(presentUser), total });
  } catch (err) {
    next(err);
  }
});

async function loadUser(req, res) {
  const id = toObjectId(req.params.id);
  if (!id) {
    res.status(404).json({ error: "Not found", message: "User not found." });
    return null;
  }
  const user = await getCollection("users").findOne({ _id: id });
  if (!user) {
    res.status(404).json({ error: "Not found", message: "User not found." });
    return null;
  }
  return user;
}

/** PATCH /api/admin/users/:id/block — an admin cannot block themselves. */
router.patch("/users/:id/block", async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const user = await loadUser(req, res);
    if (!user) return;
    if (user._id.toString() === req.user.id) {
      return res.status(400).json({ error: "Validation error", message: "You cannot block your own account." });
    }
    await getCollection("users").updateOne(
      { _id: user._id },
      { $set: { isBlocked: true, updatedAt: new Date() } },
    );
    const updated = await getCollection("users").findOne({ _id: user._id });
    res.json({ user: presentUser(updated) });
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/admin/users/:id/unblock */
router.patch("/users/:id/unblock", async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const user = await loadUser(req, res);
    if (!user) return;
    await getCollection("users").updateOne(
      { _id: user._id },
      { $set: { isBlocked: false, updatedAt: new Date() } },
    );
    const updated = await getCollection("users").findOne({ _id: user._id });
    res.json({ user: presentUser(updated) });
  } catch (err) {
    next(err);
  }
});

/** GET /api/admin/services — search by name, filter by status/category. */
router.get("/services", async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const { search, status, category } = req.query;
    const limit = parseLimit(req.query.limit, 50, 100);
    const filter = {};
    if (search) {
      filter.serviceName = { $regex: escapeRegex(search), $options: "i" };
    }
    if (status) filter.status = status;
    if (category) filter.category = category;
    const services = await getCollection("services")
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
    const total = await getCollection("services").countDocuments(filter);
    res.json({ services: services.map(presentService), total });
  } catch (err) {
    next(err);
  }
});

async function loadService(req, res) {
  const id = toObjectId(req.params.id);
  if (!id) {
    res.status(404).json({ error: "Not found", message: "Service not found." });
    return null;
  }
  const service = await getCollection("services").findOne({ _id: id });
  if (!service) {
    res.status(404).json({ error: "Not found", message: "Service not found." });
    return null;
  }
  return service;
}

async function setServiceStatus(req, res, status) {
  const service = await loadService(req, res);
  if (!service) return;
  await getCollection("services").updateOne(
    { _id: service._id },
    { $set: { status, updatedAt: new Date() } },
  );
  const updated = await getCollection("services").findOne({ _id: service._id });
  res.json({ service: presentService(updated) });
}

/** PATCH /api/admin/services/:id/approve */
router.patch("/services/:id/approve", async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    await setServiceStatus(req, res, "approved");
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/admin/services/:id/reject */
router.patch("/services/:id/reject", async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    await setServiceStatus(req, res, "rejected");
  } catch (err) {
    next(err);
  }
});

/** DELETE /api/admin/services/:id — remove an inappropriate service. */
router.delete("/services/:id", async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const service = await loadService(req, res);
    if (!service) return;
    await getCollection("services").deleteOne({ _id: service._id });
    res.json({ message: "Service deleted." });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/admin/transactions — newest first.
 * NOTE: there is deliberately NO route that lets an admin change a
 * transaction's status by hand. A payment becomes successful only through
 * the verified Stripe webhook.
 */
router.get("/transactions", async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const limit = parseLimit(req.query.limit, 50, 100);
    const transactions = await getCollection("transactions")
      .find({})
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
    const total = await getCollection("transactions").countDocuments({});
    res.json({ transactions: transactions.map(presentTransaction), total });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
