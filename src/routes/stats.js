const express = require("express");

const { getCollection, isDbConnected } = require("../db");
const { verifyJWT, requireRole } = require("../middleware/auth");

const router = express.Router();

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

/**
 * GET /api/vendor/stats — the vendor's own numbers:
 * total services, active services, pending bookings, accepted bookings,
 * and the current subscription plan.
 */
router.get(
  "/vendor/stats",
  verifyJWT,
  requireRole("vendor"),
  async (req, res, next) => {
    try {
      if (!requireDb(req, res)) return;
      const services = getCollection("services");
      const bookings = getCollection("bookings");
      const [totalServices, activeServices, pendingBookings, acceptedBookings] =
        await Promise.all([
          services.countDocuments({ vendorId: req.user.id }),
          services.countDocuments({
            vendorId: req.user.id,
            status: "approved",
            isActive: true,
          }),
          bookings.countDocuments({ vendorId: req.user.id, status: "pending" }),
          bookings.countDocuments({ vendorId: req.user.id, status: "accepted" }),
        ]);
      res.json({
        totalServices,
        activeServices,
        pendingBookings,
        acceptedBookings,
        currentPlan: req.user.subscriptionPlan || "free",
      });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * GET /api/customer/stats — the customer's own numbers:
 * total bookings, pending, accepted, cancelled.
 */
router.get(
  "/customer/stats",
  verifyJWT,
  requireRole("customer"),
  async (req, res, next) => {
    try {
      if (!requireDb(req, res)) return;
      const bookings = getCollection("bookings");
      const [totalBookings, pendingBookings, acceptedBookings, cancelledBookings] =
        await Promise.all([
          bookings.countDocuments({ customerId: req.user.id }),
          bookings.countDocuments({ customerId: req.user.id, status: "pending" }),
          bookings.countDocuments({ customerId: req.user.id, status: "accepted" }),
          bookings.countDocuments({ customerId: req.user.id, status: "cancelled" }),
        ]);
      res.json({ totalBookings, pendingBookings, acceptedBookings, cancelledBookings });
    } catch (err) {
      next(err);
    }
  },
);

module.exports = router;
