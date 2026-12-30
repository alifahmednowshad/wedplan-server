import express, { type NextFunction, type Request, type Response } from "express";
import jwt from "jsonwebtoken";

import { getCollection, isDbConnected } from "../db";
import { verifyJWT, requireRole } from "../middleware/auth";
import { toObjectId, escapeRegex, parseLimit } from "../utils";
import type { JwtPayload, ServiceDoc, UserDoc } from "../types";
import type { Filter } from "mongodb";

const router = express.Router();
const vendorRouter = express.Router();

const CATEGORIES: readonly string[] = [
  "Wedding Venues",
  "Photography & Videography",
  "Decoration & Florist",
  "Catering Services",
  "Makeup & Styling",
  "Wedding Fashion",
];

const FREE_VENDOR_ACTIVE_LIMIT = 3;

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

interface VendorInfo {
  name: string;
  businessName?: string | null;
}

/** Shape a service document for the client (matches client types/service.ts). */
function presentService(service: ServiceDoc, vendor?: VendorInfo | null): Record<string, unknown> {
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
    vendor: vendor
      ? { _id: service.vendorId, name: vendor.name, businessName: vendor.businessName || null }
      : undefined,
    createdAt: service.createdAt,
    updatedAt: service.updatedAt,
  };
}

async function loadVendorName(vendorId: string): Promise<UserDoc | null> {
  if (!vendorId) return null;
  const vendorObjectId = toObjectId(vendorId);
  if (!vendorObjectId) return null;
  const vendor = await getCollection<UserDoc>("users").findOne(
    { _id: vendorObjectId },
    { projection: { name: 1, businessName: 1 } },
  );
  return vendor;
}

/**
 * GET /api/services — public list, approved + active only.
 * Query: search (serviceName), category, location, minPrice, maxPrice,
 * sort=price_asc|price_desc, limit.
 */
router.get("/", async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    const { search, category, location, minPrice, maxPrice, sort } = req.query;
    const limit = parseLimit(req.query.limit, 50, 100);

    const filter: Filter<ServiceDoc> = { status: "approved", isActive: true };
    if (search) {
      filter.serviceName = { $regex: escapeRegex(String(search)), $options: "i" };
    }
    if (category) filter.category = String(category);
    if (location) {
      filter.location = { $regex: escapeRegex(String(location)), $options: "i" };
    }
    const price: { $gte?: number; $lte?: number } = {};
    if (minPrice !== undefined && minPrice !== "") {
      const min = Number(minPrice);
      if (!Number.isNaN(min)) price.$gte = min;
    }
    if (maxPrice !== undefined && maxPrice !== "") {
      const max = Number(maxPrice);
      if (!Number.isNaN(max)) price.$lte = max;
    }
    if (Object.keys(price).length > 0) filter.price = price;

    let cursor = getCollection<ServiceDoc>("services").find(filter).limit(limit);
    if (sort === "price_asc") cursor = cursor.sort({ price: 1 });
    else if (sort === "price_desc") cursor = cursor.sort({ price: -1 });
    else cursor = cursor.sort({ createdAt: -1 });

    const services = await cursor.toArray();
    const total = await getCollection<ServiceDoc>("services").countDocuments(filter);
    const presented = [];
    for (const s of services) {
      presented.push(presentService(s, await loadVendorName(s.vendorId)));
    }
    res.json({ services: presented, total });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/services/:id — public when approved + active.
 * The owner or an admin can also see their own pending/rejected service.
 */
router.get("/:id", async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    const id = toObjectId(req.params.id);
    if (!id) {
      res.status(404).json({ error: "Not found", message: "Service not found." });
      return;
    }
    const service = await getCollection<ServiceDoc>("services").findOne({ _id: id });
    if (!service) {
      res.status(404).json({ error: "Not found", message: "Service not found." });
      return;
    }

    const isPublic = service.status === "approved" && service.isActive;
    if (!isPublic) {
      // Not public: only the owner or an admin may see it. Try JWT if sent.
      let allowed = false;
      const header = req.headers.authorization || "";
      if (header.startsWith("Bearer ")) {
        try {
          const payload = jwt.verify(
            header.slice(7),
            process.env.JWT_SECRET || "dev-jwt-secret-change-me-in-production",
          ) as JwtPayload;
          allowed = payload.id === service.vendorId || payload.role === "admin";
        } catch {
          allowed = false;
        }
      }
      if (!allowed) {
        res.status(404).json({ error: "Not found", message: "Service not found." });
        return;
      }
    }

    res.json({ service: presentService(service, await loadVendorName(service.vendorId)) });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/services — vendor only. New services start as pending and
 * become public only after admin approval. Free vendors are limited to
 * 3 active (approved + active) services; the 4th is rejected with 403.
 */
router.post("/", verifyJWT, requireRole("vendor"), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized", message: "Sign in first." });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const serviceName = body.serviceName as string | undefined;
    const category = body.category as string | undefined;
    const description = body.description as string | undefined;
    const price = body.price as number | string | undefined;
    const location = body.location as string | undefined;
    const images = body.images as string[] | undefined;

    if (!serviceName || typeof serviceName !== "string" || !serviceName.trim()) {
      res.status(400).json({ error: "Validation error", message: "serviceName is required." });
      return;
    }
    if (!category || !CATEGORIES.includes(category)) {
      res.status(400).json({
        error: "Validation error",
        message: `category must be one of: ${CATEGORIES.join(", ")}.`,
      });
      return;
    }
    if (!description || typeof description !== "string" || !description.trim()) {
      res.status(400).json({ error: "Validation error", message: "description is required." });
      return;
    }
    const priceNum = Number(price);
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      res.status(400).json({ error: "Validation error", message: "price must be a positive number." });
      return;
    }
    if (!location || typeof location !== "string" || !location.trim()) {
      res.status(400).json({ error: "Validation error", message: "location is required." });
      return;
    }
    if (images !== undefined && (!Array.isArray(images) || images.some((i) => typeof i !== "string"))) {
      res.status(400).json({ error: "Validation error", message: "images must be an array of URL strings." });
      return;
    }

    // Free-plan limit: at most 3 active (approved + active) services.
    if (req.user.subscriptionPlan !== "premium") {
      const activeCount = await getCollection<ServiceDoc>("services").countDocuments({
        vendorId: req.user.id,
        status: "approved",
        isActive: true,
      });
      if (activeCount >= FREE_VENDOR_ACTIVE_LIMIT) {
        res.status(403).json({
          error: "Service limit reached",
          message: `Free plan allows up to ${FREE_VENDOR_ACTIVE_LIMIT} active services. Upgrade to Premium for unlimited services.`,
        });
        return;
      }
    }

    const now = new Date();
    const doc: ServiceDoc = {
      serviceName: serviceName.trim(),
      category,
      description: description.trim(),
      price: priceNum,
      location: location.trim(),
      images: images || [],
      vendorId: req.user.id,
      status: "pending",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    const result = await getCollection<ServiceDoc>("services").insertOne(doc);
    res.status(201).json({
      service: presentService({ ...doc, _id: result.insertedId }, {
        name: req.user.name,
        businessName: req.user.businessName,
      }),
    });
  } catch (err) {
    next(err);
  }
});

/** GET /api/vendor/services — the vendor's own services, any status. */
vendorRouter.get("/services", verifyJWT, requireRole("vendor"), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized", message: "Sign in first." });
      return;
    }
    const services = await getCollection<ServiceDoc>("services")
      .find({ vendorId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();
    res.json({
      services: services.map((s) =>
        presentService(s, { name: req.user!.name, businessName: req.user!.businessName }),
      ),
    });
  } catch (err) {
    next(err);
  }
});

async function loadOwnedService(req: Request, res: Response): Promise<ServiceDoc | null> {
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
  if (!req.user || service.vendorId !== req.user.id) {
    res.status(403).json({
      error: "Forbidden",
      message: "You can only manage your own services.",
    });
    return null;
  }
  return service;
}

/** PUT /api/services/:id — vendor, own service only. */
router.put("/:id", verifyJWT, requireRole("vendor"), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized", message: "Sign in first." });
      return;
    }
    const service = await loadOwnedService(req, res);
    if (!service) return;

    const updates: Partial<ServiceDoc> = {};
    const body = (req.body ?? {}) as Record<string, unknown>;
    const serviceName = body.serviceName as string | undefined;
    const category = body.category as string | undefined;
    const description = body.description as string | undefined;
    const price = body.price as number | string | undefined;
    const location = body.location as string | undefined;
    const images = body.images as string[] | undefined;
    if (serviceName !== undefined) {
      if (typeof serviceName !== "string" || !serviceName.trim()) {
        res.status(400).json({ error: "Validation error", message: "serviceName must be a non-empty string." });
        return;
      }
      updates.serviceName = serviceName.trim();
    }
    if (category !== undefined) {
      if (!CATEGORIES.includes(category)) {
        res.status(400).json({ error: "Validation error", message: `category must be one of: ${CATEGORIES.join(", ")}.` });
        return;
      }
      updates.category = category;
    }
    if (description !== undefined) {
      if (typeof description !== "string" || !description.trim()) {
        res.status(400).json({ error: "Validation error", message: "description must be a non-empty string." });
        return;
      }
      updates.description = description.trim();
    }
    if (price !== undefined) {
      const priceNum = Number(price);
      if (!Number.isFinite(priceNum) || priceNum <= 0) {
        res.status(400).json({ error: "Validation error", message: "price must be a positive number." });
        return;
      }
      updates.price = priceNum;
    }
    if (location !== undefined) {
      if (typeof location !== "string" || !location.trim()) {
        res.status(400).json({ error: "Validation error", message: "location must be a non-empty string." });
        return;
      }
      updates.location = location.trim();
    }
    if (images !== undefined) {
      if (!Array.isArray(images) || images.some((i) => typeof i !== "string")) {
        res.status(400).json({ error: "Validation error", message: "images must be an array of URL strings." });
        return;
      }
      updates.images = images;
    }
    if (Object.keys(updates).length === 0) {
      res.status(400).json({ error: "Validation error", message: "Nothing to update." });
      return;
    }
    updates.updatedAt = new Date();
    await getCollection<ServiceDoc>("services").updateOne({ _id: service._id }, { $set: updates });
    const updated = await getCollection<ServiceDoc>("services").findOne({ _id: service._id });
    if (!updated) {
      res.status(404).json({ error: "Not found", message: "Service not found." });
      return;
    }
    res.json({ service: presentService(updated, { name: req.user.name, businessName: req.user.businessName }) });
  } catch (err) {
    next(err);
  }
});

/** DELETE /api/services/:id — vendor, own service only. */
router.delete("/:id", verifyJWT, requireRole("vendor"), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    const service = await loadOwnedService(req, res);
    if (!service) return;
    await getCollection<ServiceDoc>("services").deleteOne({ _id: service._id });
    res.json({ message: "Service deleted." });
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/services/:id/availability — vendor, own service only. */
router.patch("/:id/availability", verifyJWT, requireRole("vendor"), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized", message: "Sign in first." });
      return;
    }
    const service = await loadOwnedService(req, res);
    if (!service) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const isActive = body.isActive as boolean | undefined;
    if (typeof isActive !== "boolean") {
      res.status(400).json({ error: "Validation error", message: "isActive must be a boolean." });
      return;
    }
    if (
      isActive &&
      !service.isActive &&
      service.status === "approved" &&
      req.user.subscriptionPlan !== "premium"
    ) {
      const activeCount = await getCollection<ServiceDoc>("services").countDocuments({
        vendorId: req.user.id,
        status: "approved",
        isActive: true,
      });
      if (activeCount >= FREE_VENDOR_ACTIVE_LIMIT) {
        res.status(403).json({
          error: "Service limit reached",
          message: `Free plan allows up to ${FREE_VENDOR_ACTIVE_LIMIT} active services. Upgrade to Premium for unlimited services.`,
        });
        return;
      }
    }
    await getCollection<ServiceDoc>("services").updateOne(
      { _id: service._id },
      { $set: { isActive, updatedAt: new Date() } },
    );
    const updated = await getCollection<ServiceDoc>("services").findOne({ _id: service._id });
    if (!updated) {
      res.status(404).json({ error: "Not found", message: "Service not found." });
      return;
    }
    res.json({ service: presentService(updated, { name: req.user.name, businessName: req.user.businessName }) });
  } catch (err) {
    next(err);
  }
});

export { router, vendorRouter, CATEGORIES };
