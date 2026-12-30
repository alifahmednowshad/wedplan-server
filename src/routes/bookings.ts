import express, { type NextFunction, type Request, type Response } from "express";

import { getCollection, isDbConnected } from "../db";
import { verifyJWT, requireRole } from "../middleware/auth";
import { toObjectId, normalizeDate } from "../utils";
import type { BookingDoc, BookingStatus, ServiceDoc } from "../types";

const router = express.Router();
const vendorRouter = express.Router();

const ACTIVE_BOOKING_STATUSES: BookingStatus[] = ["pending", "accepted"];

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

function presentBooking(booking: BookingDoc, service: ServiceDoc | null): Record<string, unknown> {
  return {
    _id: booking._id ? booking._id.toString() : "",
    serviceId: booking.serviceId,
    vendorId: booking.vendorId,
    customerId: booking.customerId,
    customerName: booking.customerName || null,
    eventDate: booking.eventDate,
    eventLocation: booking.eventLocation,
    message: booking.message || "",
    status: booking.status,
    service: service
      ? {
          serviceName: service.serviceName,
          images: service.images || [],
          price: service.price,
          location: service.location,
          category: service.category,
        }
      : null,
    createdAt: booking.createdAt,
    updatedAt: booking.updatedAt,
  };
}

async function attachService(booking: BookingDoc): Promise<Record<string, unknown>> {
  const serviceId = toObjectId(booking.serviceId);
  if (!serviceId) return presentBooking(booking, null);
  const service = await getCollection<ServiceDoc>("services").findOne({ _id: serviceId });
  return presentBooking(booking, service);
}

/**
 * POST /api/bookings — customer only.
 * serviceId, eventDate (YYYY-MM-DD), eventLocation, message.
 * The service must be approved + active; a vendor cannot book their own
 * service; admins cannot book (requireRole customer); one active
 * (pending/accepted) booking per service + date — duplicates get 409.
 * vendorId always comes from the service, never from the client.
 */
router.post("/", verifyJWT, requireRole("customer"), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized", message: "Sign in first." });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const serviceId = body.serviceId as string | undefined;
    const eventDate = body.eventDate as string | undefined;
    const eventLocation = body.eventLocation as string | undefined;
    const message = body.message as string | undefined;

    const serviceObjectId = toObjectId(serviceId);
    if (!serviceObjectId) {
      res.status(400).json({ error: "Validation error", message: "serviceId is required and must be a valid id." });
      return;
    }
    const normalizedDate = normalizeDate(eventDate);
    if (!normalizedDate) {
      res.status(400).json({ error: "Validation error", message: "eventDate is required and must be a real date (YYYY-MM-DD)." });
      return;
    }
    if (normalizedDate < new Date().toISOString().slice(0, 10)) {
      res.status(400).json({ error: "Validation error", message: "Event date cannot be in the past." });
      return;
    }
    if (!eventLocation || typeof eventLocation !== "string" || !eventLocation.trim()) {
      res.status(400).json({ error: "Validation error", message: "eventLocation is required." });
      return;
    }
    if (message !== undefined && typeof message !== "string") {
      res.status(400).json({ error: "Validation error", message: "message must be a string." });
      return;
    }

    const service = await getCollection<ServiceDoc>("services").findOne({ _id: serviceObjectId });
    if (!service || service.status !== "approved" || !service.isActive) {
      res.status(404).json({ error: "Not found", message: "Service is not available for booking." });
      return;
    }
    if (service.vendorId === req.user.id) {
      res.status(403).json({
        error: "Forbidden",
        message: "You cannot book your own service.",
      });
      return;
    }

    const duplicate = await getCollection<BookingDoc>("bookings").findOne({
      serviceId: service._id ? service._id.toString() : "",
      eventDate: normalizedDate,
      status: { $in: ACTIVE_BOOKING_STATUSES },
    });
    if (duplicate) {
      res.status(409).json({
        error: "Conflict",
        message: "This service already has an active booking on that date.",
      });
      return;
    }

    const now = new Date();
    const doc: BookingDoc = {
      serviceId: service._id ? service._id.toString() : "",
      vendorId: service.vendorId,
      customerId: req.user.id,
      customerName: req.user.name,
      eventDate: normalizedDate,
      eventLocation: eventLocation.trim(),
      message: message ? message.trim() : "",
      status: "pending",
      createdAt: now,
      updatedAt: now,
    };
    let insertedId: NonNullable<BookingDoc["_id"]>;
    try {
      const result = await getCollection<BookingDoc>("bookings").insertOne(doc);
      insertedId = result.insertedId;
    } catch (insertError) {
      // The unique partial index is the final guard against simultaneous
      // requests that both passed the earlier availability check.
      if ((insertError as { code?: number }).code === 11000) {
        res.status(409).json({
          error: "Conflict",
          message: "This service already has an active booking on that date.",
        });
        return;
      }
      throw insertError;
    }
    const created = await getCollection<BookingDoc>("bookings").findOne({ _id: insertedId });
    if (!created) {
      res.status(404).json({ error: "Not found", message: "Booking not found." });
      return;
    }
    res.status(201).json({ booking: await attachService(created) });
  } catch (err) {
    next(err);
  }
});

/** GET /api/bookings/my — the customer's own bookings. */
router.get("/my", verifyJWT, requireRole("customer"), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized", message: "Sign in first." });
      return;
    }
    const bookings = await getCollection<BookingDoc>("bookings")
      .find({ customerId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();
    const presented = [];
    for (const b of bookings) presented.push(await attachService(b));
    res.json({ bookings: presented });
  } catch (err) {
    next(err);
  }
});

/** GET /api/vendor/bookings — only the vendor's own bookings. */
vendorRouter.get("/bookings", verifyJWT, requireRole("vendor"), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized", message: "Sign in first." });
      return;
    }
    const bookings = await getCollection<BookingDoc>("bookings")
      .find({ vendorId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();
    const presented = [];
    for (const b of bookings) presented.push(await attachService(b));
    res.json({ bookings: presented });
  } catch (err) {
    next(err);
  }
});

async function loadOwnedVendorBooking(req: Request, res: Response): Promise<BookingDoc | null> {
  const id = toObjectId(req.params.id);
  if (!id) {
    res.status(404).json({ error: "Not found", message: "Booking not found." });
    return null;
  }
  const booking = await getCollection<BookingDoc>("bookings").findOne({ _id: id });
  if (!booking) {
    res.status(404).json({ error: "Not found", message: "Booking not found." });
    return null;
  }
  if (!req.user || booking.vendorId !== req.user.id) {
    res.status(403).json({
      error: "Forbidden",
      message: "You can only manage your own bookings.",
    });
    return null;
  }
  return booking;
}

function requirePending(booking: BookingDoc, res: Response): boolean {
  if (booking.status !== "pending") {
    res.status(409).json({
      error: "Conflict",
      message: `This booking has already been decided (${booking.status}) and cannot be changed.`,
    });
    return false;
  }
  return true;
}

async function setBookingStatus(booking: BookingDoc, status: BookingStatus): Promise<Record<string, unknown> | null> {
  // The pending condition makes the decision atomic: concurrent accept/reject
  // requests cannot both succeed after the initial read.
  const result = await getCollection<BookingDoc>("bookings").updateOne(
    { _id: booking._id, status: "pending" },
    { $set: { status, updatedAt: new Date() } },
  );
  if (result.modifiedCount === 0) return null;
  const updated = await getCollection<BookingDoc>("bookings").findOne({ _id: booking._id });
  if (!updated) throw new Error("Booking not found after update.");
  return attachService(updated);
}

/** PATCH /api/bookings/:id/accept — vendor, pending only, one decision. */
router.patch("/:id/accept", verifyJWT, requireRole("vendor"), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    const booking = await loadOwnedVendorBooking(req, res);
    if (!booking) return;
    if (!requirePending(booking, res)) return;
    const updated = await setBookingStatus(booking, "accepted");
    if (!updated) {
      res.status(409).json({ error: "Conflict", message: "This booking has already been decided." });
      return;
    }
    res.json({ booking: updated });
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/bookings/:id/reject — vendor, pending only, one decision. */
router.patch("/:id/reject", verifyJWT, requireRole("vendor"), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    const booking = await loadOwnedVendorBooking(req, res);
    if (!booking) return;
    if (!requirePending(booking, res)) return;
    const updated = await setBookingStatus(booking, "rejected");
    if (!updated) {
      res.status(409).json({ error: "Conflict", message: "This booking has already been decided." });
      return;
    }
    res.json({ booking: updated });
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/bookings/:id/cancel — customer, own pending booking only. */
router.patch("/:id/cancel", verifyJWT, requireRole("customer"), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!requireDb(req, res)) return;
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized", message: "Sign in first." });
      return;
    }
    const id = toObjectId(req.params.id);
    if (!id) {
      res.status(404).json({ error: "Not found", message: "Booking not found." });
      return;
    }
    const booking = await getCollection<BookingDoc>("bookings").findOne({ _id: id });
    if (!booking) {
      res.status(404).json({ error: "Not found", message: "Booking not found." });
      return;
    }
    if (booking.customerId !== req.user.id) {
      res.status(403).json({
        error: "Forbidden",
        message: "You can only cancel your own bookings.",
      });
      return;
    }
    if (!requirePending(booking, res)) return;
    const updated = await setBookingStatus(booking, "cancelled");
    if (!updated) {
      res.status(409).json({ error: "Conflict", message: "This booking has already been decided." });
      return;
    }
    res.json({ booking: updated });
  } catch (err) {
    next(err);
  }
});

export { router, vendorRouter };
