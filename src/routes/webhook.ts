import express, { type NextFunction, type Request, type Response } from "express";
import Stripe from "stripe";

import { getCollection, isDbConnected } from "../db";
import { toObjectId } from "../utils";
import type { TransactionDoc, UserDoc } from "../types";

const router = express.Router();

function getStripe(): Stripe | null {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  return new Stripe(process.env.STRIPE_SECRET_KEY);
}

/**
 * POST /api/webhooks/stripe
 * Mounted with express.raw() BEFORE the JSON parser (see src/index.ts).
 * Verifies the Stripe signature, then handles ONLY
 * checkout.session.completed:
 *   - saves the transaction (vendorId, plan, amount, currency,
 *     stripeSessionId, stripeSubscriptionId, status)
 *   - upgrades the vendor: subscriptionPlan=premium,
 *     subscriptionExpiresAt = now + 365 days
 * Premium is activated ONLY here — never from the success-page redirect
 * and never by an admin by hand.
 */
router.post(
  "/stripe",
  express.raw({ type: "application/json" }),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const stripe = getStripe();
      if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) {
        res.status(503).json({
          error: "Payments unavailable",
          message: "Stripe webhook is not configured on this server.",
        });
        return;
      }

      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(
          req.body as Buffer,
          req.headers["stripe-signature"] as string,
          process.env.STRIPE_WEBHOOK_SECRET,
        );
      } catch (err) {
        console.error("[webhook] Signature verification failed:", (err as Error).message);
        res.status(400).json({
          error: "Bad request",
          message: "Webhook signature verification failed.",
        });
        return;
      }

      if (event.type === "checkout.session.completed") {
        const session = event.data.object as Stripe.Checkout.Session;
        const userId = session.metadata?.userId;
        const plan = session.metadata?.plan || "premium";

        if (!userId) {
          console.error("[webhook] checkout.session.completed without userId metadata.");
        } else if (!isDbConnected()) {
          console.error("[webhook] Database not connected; cannot record transaction.");
        } else {
          const transactions = getCollection<TransactionDoc>("transactions");
          const existing = await transactions.findOne({
            stripeSessionId: session.id,
          });
          if (!existing) {
            await transactions.insertOne({
              vendorId: userId,
              plan,
              amount: session.amount_total || 0,
              currency: (session.currency || "usd").toLowerCase(),
              stripeSessionId: session.id,
              stripeSubscriptionId:
                typeof session.subscription === "string" ? session.subscription : null,
              status: "completed",
              createdAt: new Date(),
            });
          }

          const expiresAt = new Date();
          expiresAt.setDate(expiresAt.getDate() + 365);
          const userObjectId = toObjectId(userId);
          if (!userObjectId) {
            console.error(`[webhook] Invalid userId in metadata: ${userId}`);
          } else {
            await getCollection<UserDoc>("users").updateOne(
              { _id: userObjectId },
              {
                $set: {
                  subscriptionPlan: "premium",
                  subscriptionExpiresAt: expiresAt,
                  updatedAt: new Date(),
                },
              },
            );
            console.log(`[webhook] Premium activated for user ${userId} (session ${session.id}).`);
          }
        }
      } else {
        console.log(`[webhook] Ignored event type: ${event.type}`);
      }

      res.json({ received: true });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
