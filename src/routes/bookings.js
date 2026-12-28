const express = require("express");

const { getCollection, isDbConnected } = require("../db");
const { verifyJWT, requireRole } = require("../middleware/auth");
const { toObjectId, normalizeDate } = require("../utils");

const router = express.Router();
const vendorRouter = express.Router();

const ACTIVE_BOOKING_STATUSES = ["pending", "accepted"];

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

function presentBooking(booking, service) {
  return {
    _id: booking._id.toString(),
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

async function attachService(booking) {
  const service = await getCollection("services").findOne({
    _id: toObjectId(booking.serviceId),
  });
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
router.post("/", verifyJWT, requireRole("customer"), async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const { serviceId, eventDate, eventLocation, message } = req.body || {};

    const serviceObjectId = toObjectId(serviceId);
    if (!serviceObjectId) {
      return res.status(400).json({ error: "Validation error", message: "serviceId is required and must be a valid id." });
    }
    const normalizedDate = normalizeDate(eventDate);
    if (!normalizedDate) {
      return res.status(400).json({ error: "Validation error", message: "eventDate is required (YYYY-MM-DD)." });
    }
    if (!eventLocation || typeof eventLocation !== "string" || !eventLocation.trim()) {
      return res.status(400).json({ error: "Validation error", message: "eventLocation is required." });
    }
    if (message !== undefined && typeof message !== "string") {
      return res.status(400).json({ error: "Validation error", message: "message must be a string." });
    }

    const service = await getCollection("services").findOne({ _id: serviceObjectId });
    if (!service || service.status !== "approved" || !service.isActive) {
      return res.status(404).json({ error: "Not found", message: "Service is not available for booking." });
    }
    if (service.vendorId === req.user.id) {
      return res.status(403).json({
        error: "Forbidden",
        message: "You cannot book your own service.",
      });
    }

    const duplicate = await getCollection("bookings").findOne({
      serviceId: service._id.toString(),
      eventDate: normalizedDate,
      status: { $in: ACTIVE_BOOKING_STATUSES },
    });
    if (duplicate) {
      return res.status(409).json({
        error: "Conflict",
        message: "This service already has an active booking on that date.",
      });
    }

    const now = new Date();
    const doc = {
      serviceId: service._id.toString(),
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
    const result = await getCollection("bookings").insertOne(doc);
    const created = await getCollection("bookings").findOne({ _id: result.insertedId });
    res.status(201).json({ booking: await attachService(created) });
  } catch (err) {
    next(err);
  }
});

/** GET /api/bookings/my — the customer's own bookings. */
router.get("/my", verifyJWT, requireRole("customer"), async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const bookings = await getCollection("bookings")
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
vendorRouter.get("/bookings", verifyJWT, requireRole("vendor"), async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const bookings = await getCollection("bookings")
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

async function loadOwnedVendorBooking(req, res) {
  const id = toObjectId(req.params.id);
  if (!id) {
    res.status(404).json({ error: "Not found", message: "Booking not found." });
    return null;
  }
  const booking = await getCollection("bookings").findOne({ _id: id });
  if (!booking) {
    res.status(404).json({ error: "Not found", message: "Booking not found." });
    return null;
  }
  if (booking.vendorId !== req.user.id) {
    res.status(403).json({
      error: "Forbidden",
      message: "You can only manage your own bookings.",
    });
    return null;
  }
  return booking;
}

function requirePending(booking, res) {
  if (booking.status !== "pending") {
    res.status(409).json({
      error: "Conflict",
      message: `This booking has already been decided (${booking.status}) and cannot be changed.`,
    });
    return false;
  }
  return true;
}

async function setBookingStatus(booking, status) {
  await getCollection("bookings").updateOne(
    { _id: booking._id },
    { $set: { status, updatedAt: new Date() } },
  );
  const updated = await getCollection("bookings").findOne({ _id: booking._id });
  return attachService(updated);
}

/** PATCH /api/bookings/:id/accept — vendor, pending only, one decision. */
router.patch("/:id/accept", verifyJWT, requireRole("vendor"), async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const booking = await loadOwnedVendorBooking(req, res);
    if (!booking) return;
    if (!requirePending(booking, res)) return;
    res.json({ booking: await setBookingStatus(booking, "accepted") });
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/bookings/:id/reject — vendor, pending only, one decision. */
router.patch("/:id/reject", verifyJWT, requireRole("vendor"), async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const booking = await loadOwnedVendorBooking(req, res);
    if (!booking) return;
    if (!requirePending(booking, res)) return;
    res.json({ booking: await setBookingStatus(booking, "rejected") });
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/bookings/:id/cancel — customer, own pending booking only. */
router.patch("/:id/cancel", verifyJWT, requireRole("customer"), async (req, res, next) => {
  try {
    if (!requireDb(req, res)) return;
    const id = toObjectId(req.params.id);
    if (!id) {
      return res.status(404).json({ error: "Not found", message: "Booking not found." });
    }
    const booking = await getCollection("bookings").findOne({ _id: id });
    if (!booking) {
      return res.status(404).json({ error: "Not found", message: "Booking not found." });
    }
    if (booking.customerId !== req.user.id) {
      return res.status(403).json({
        error: "Forbidden",
        message: "You can only cancel your own bookings.",
      });
    }
    if (!requirePending(booking, res)) return;
    res.json({ booking: await setBookingStatus(booking, "cancelled") });
  } catch (err) {
    next(err);
  }
});

module.exports = { router, vendorRouter };
