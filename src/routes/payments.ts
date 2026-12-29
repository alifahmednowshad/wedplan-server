import express, { type NextFunction, type Request, type Response } from "express";
import Stripe from "stripe";

import { verifyJWT, requireRole } from "../middleware/auth";

const router = express.Router();

const CLIENT_URL: string = process.env.CLIENT_URL || "http://localhost:3000";
const PREMIUM_PRICE_USD: number =
  Number.parseInt(process.env.STRIPE_PREMIUM_PRICE_USD || "", 10) || 49;
const PREMIUM_AMOUNT_CENTS = PREMIUM_PRICE_USD * 100;

function getStripe(): Stripe | null {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  // Created lazily so the server can start without Stripe configured.
  return new Stripe(process.env.STRIPE_SECRET_KEY);
}

/**
 * POST /api/payments/create-checkout-session — vendor only, for themselves.
 * Creates a Stripe Checkout session for the Premium plan (1 year).
 * Premium is NEVER activated here — only the verified webhook does that.
 * Without a Stripe key this returns 503.
 */
router.post(
  "/create-checkout-session",
  verifyJWT,
  requireRole("vendor"),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const stripe = getStripe();
      if (!stripe) {
        res.status(503).json({
          error: "Payments unavailable",
          message: "Stripe is not configured on this server (STRIPE_SECRET_KEY missing).",
        });
        return;
      }
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized", message: "Sign in first." });
        return;
      }

      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        line_items: [
          {
            price_data: {
              currency: "usd",
              unit_amount: PREMIUM_AMOUNT_CENTS,
              recurring: { interval: "year", interval_count: 1 },
              product_data: { name: "WedPlan Premium — 1 Year" },
            },
            quantity: 1,
          },
        ],
        metadata: {
          userId: req.user.id,
          vendorId: req.user.id,
          plan: "premium",
        },
        success_url: `${CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${CLIENT_URL}/payment/cancel`,
      });

      res.json({ url: session.url, sessionId: session.id });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
