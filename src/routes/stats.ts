import express, { type NextFunction, type Request, type Response } from "express";

import { getCollection, isDbConnected } from "../db";
import { verifyJWT, requireRole } from "../middleware/auth";
import type { BookingDoc, ServiceDoc } from "../types";

const router = express.Router();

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

/**
 * GET /api/vendor/stats — the vendor's own numbers:
 * total services, active services, pending bookings, accepted bookings,
 * and the current subscription plan.
 */
router.get(
  "/vendor/stats",
  verifyJWT,
  requireRole("vendor"),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!requireDb(req, res)) return;
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized", message: "Sign in first." });
        return;
      }
      const services = getCollection<ServiceDoc>("services");
      const bookings = getCollection<BookingDoc>("bookings");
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
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!requireDb(req, res)) return;
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized", message: "Sign in first." });
        return;
      }
      const bookings = getCollection<BookingDoc>("bookings");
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

export default router;
