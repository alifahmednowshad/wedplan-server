import express, { type NextFunction, type Request, type Response } from "express";

import { getCollection, isDbConnected } from "../db";
import { verifyJWT, requireRole } from "../middleware/auth";
import { toObjectId, escapeRegex, parseLimit } from "../utils";
import type { ServiceDoc, ServiceStatus, TransactionDoc, UserDoc } from "../types";
import type { Filter } from "mongodb";

const router = express.Router();

// Every admin route requires a signed-in admin.
router.use(verifyJWT, requireRole("admin"));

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

function presentService(service: ServiceDoc): Record<string, unknown> {
  return {
    _id: service._id ? service._id.toString() : "",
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

function presentTransaction(tx: TransactionDoc): Record<string, unknown> {
  return {
    _id: tx._id ? tx._id.toString() : "",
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
router.get("/stats", async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    const users = getCollection<UserDoc>("users");
    const services = getCollection<ServiceDoc>("services");
    const transactions = getCollection<TransactionDoc>("transactions");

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
      .aggregate<{ total: number }>([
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
router.get("/users", async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    const { search, role } = req.query;
    const limit = parseLimit(req.query.limit, 50, 100);
    const filter: Filter<UserDoc> = {};
    if (search) {
      const rx = { $regex: escapeRegex(String(search)), $options: "i" };
      filter.$or = [{ name: rx }, { email: rx }];
    }
    if (role) filter.role = String(role) as UserDoc["role"];
    const users = await getCollection<UserDoc>("users")
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
    const total = await getCollection<UserDoc>("users").countDocuments(filter);
    res.json({ users: users.map(presentUser), total });
  } catch (err) {
    next(err);
  }
});

async function loadUser(req: Request, res: Response): Promise<UserDoc | null> {
  const id = toObjectId(req.params.id);
  if (!id) {
    res.status(404).json({ error: "Not found", message: "User not found." });
    return null;
  }
  const user = await getCollection<UserDoc>("users").findOne({ _id: id });
  if (!user) {
    res.status(404).json({ error: "Not found", message: "User not found." });
    return null;
  }
  return user;
}

/** PATCH /api/admin/users/:id/block — an admin cannot block themselves. */
router.patch("/users/:id/block", async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    const user = await loadUser(req, res);
    if (!user) return;
    if (req.user && user._id && user._id.toString() === req.user.id) {
      res.status(400).json({ error: "Validation error", message: "You cannot block your own account." });
      return;
    }
    await getCollection<UserDoc>("users").updateOne(
      { _id: user._id },
      { $set: { isBlocked: true, updatedAt: new Date() } },
    );
    const updated = await getCollection<UserDoc>("users").findOne({ _id: user._id });
    if (!updated) {
      res.status(404).json({ error: "Not found", message: "User not found." });
      return;
    }
    res.json({ user: presentUser(updated) });
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/admin/users/:id/unblock */
router.patch("/users/:id/unblock", async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    const user = await loadUser(req, res);
    if (!user) return;
    await getCollection<UserDoc>("users").updateOne(
      { _id: user._id },
      { $set: { isBlocked: false, updatedAt: new Date() } },
    );
    const updated = await getCollection<UserDoc>("users").findOne({ _id: user._id });
    if (!updated) {
      res.status(404).json({ error: "Not found", message: "User not found." });
      return;
    }
    res.json({ user: presentUser(updated) });
  } catch (err) {
    next(err);
  }
});

/** GET /api/admin/services — search by name, filter by status/category. */
router.get("/services", async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    const { search, status, category } = req.query;
    const limit = parseLimit(req.query.limit, 50, 100);
    const filter: Filter<ServiceDoc> = {};
    if (search) {
      filter.serviceName = { $regex: escapeRegex(String(search)), $options: "i" };
    }
    if (status) filter.status = String(status) as ServiceStatus;
    if (category) filter.category = String(category);
    const services = await getCollection<ServiceDoc>("services")
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
    const total = await getCollection<ServiceDoc>("services").countDocuments(filter);
    res.json({ services: services.map(presentService), total });
  } catch (err) {
    next(err);
  }
});

async function loadService(req: Request, res: Response): Promise<ServiceDoc | null> {
  const id = toObjectId(req.params.id);
  if (!id) {
    res.status(404).json({ error: "Not found", message: "Service not found." });
    return null;
  }
  const service = await getCollection<ServiceDoc>("services").findOne({ _id: id });
  if (!service) {
    res.status(404).json({ error: "Not found", message: "Service not found." });
    return null;
  }
  return service;
}

async function setServiceStatus(req: Request, res: Response, status: ServiceStatus): Promise<void> {
  const service = await loadService(req, res);
  if (!service) return;

  // Enforce the Free plan cap at approval time as well as creation time.
  // Pending services do not count toward the three active approved services.
  if (status === "approved" && service.status !== "approved") {
    const vendorObjectId = toObjectId(service.vendorId);
    const vendor = vendorObjectId
      ? await getCollection<UserDoc>("users").findOne({ _id: vendorObjectId })
      : null;
    if (!vendor || (vendor.subscriptionPlan || "free") !== "premium") {
      const activeCount = await getCollection<ServiceDoc>("services").countDocuments({
        vendorId: service.vendorId,
        status: "approved",
        isActive: true,
      });
      if (activeCount >= 3) {
        res.status(403).json({
          error: "Service limit reached",
          message: "This vendor is on the Free plan and already has 3 active services. They must upgrade to Premium before another service can be approved.",
        });
        return;
      }
    }
  }

  await getCollection<ServiceDoc>("services").updateOne(
    { _id: service._id },
    { $set: { status, updatedAt: new Date() } },
  );
  const updated = await getCollection<ServiceDoc>("services").findOne({ _id: service._id });
  if (!updated) {
    res.status(404).json({ error: "Not found", message: "Service not found." });
    return;
  }
  res.json({ service: presentService(updated) });
}

/** PATCH /api/admin/services/:id/approve */
router.patch("/services/:id/approve", async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    await setServiceStatus(req, res, "approved");
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/admin/services/:id/reject */
router.patch("/services/:id/reject", async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    await setServiceStatus(req, res, "rejected");
  } catch (err) {
    next(err);
  }
});

/** DELETE /api/admin/services/:id — remove an inappropriate service. */
router.delete("/services/:id", async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    const service = await loadService(req, res);
    if (!service) return;
    await getCollection<ServiceDoc>("services").deleteOne({ _id: service._id });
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
router.get("/transactions", async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    const limit = parseLimit(req.query.limit, 50, 100);
    const transactions = await getCollection<TransactionDoc>("transactions")
      .find({})
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
    const total = await getCollection<TransactionDoc>("transactions").countDocuments({});
    const withVendors = await Promise.all(
      transactions.map(async (transaction) => {
        const vendorObjectId = toObjectId(transaction.vendorId);
        const vendor = vendorObjectId
          ? await getCollection<UserDoc>("users").findOne(
              { _id: vendorObjectId },
              { projection: { name: 1, email: 1 } },
            )
          : null;
        return {
          ...presentTransaction(transaction),
          vendor: vendor ? { name: vendor.name, email: vendor.email } : null,
        };
      }),
    );
    res.json({ transactions: withVendors, total });
  } catch (err) {
    next(err);
  }
});

export default router;
