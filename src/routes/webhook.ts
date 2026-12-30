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
 * Verifies the Stripe signature and handles checkout completion plus
 * subscription cancellation/expiration events:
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

        if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") {
          console.warn(`[webhook] Checkout session ${session.id} is not paid; Premium was not activated.`);
        } else if (!userId) {
          console.error("[webhook] checkout.session.completed without userId metadata.");
        } else if (!isDbConnected()) {
          console.error("[webhook] Database not connected; cannot record transaction.");
        } else {
          const transactions = getCollection<TransactionDoc>("transactions");
          const existing = await transactions.findOne({
            stripeSessionId: session.id,
          });
          let transactionCreatedAt = existing?.createdAt || new Date();
          let transactionStatus = existing?.status || "completed";

          if (!existing) {
            const createdAt = new Date();
            try {
              await transactions.insertOne({
                vendorId: userId,
                plan,
                amount: session.amount_total || 0,
                currency: (session.currency || "usd").toLowerCase(),
                stripeSessionId: session.id,
                stripeSubscriptionId:
                  typeof session.subscription === "string" ? session.subscription : null,
                status: "completed",
                createdAt,
              });
              transactionCreatedAt = createdAt;
            } catch (insertError) {
              // A concurrent delivery may have inserted the same session.
              if ((insertError as { code?: number }).code !== 11000) throw insertError;
              const latest = await transactions.findOne({ stripeSessionId: session.id });
              if (latest) {
                transactionCreatedAt = latest.createdAt;
                transactionStatus = latest.status;
              }
            }
          }

          // Reapply the entitlement if a previous delivery saved the
          // transaction but failed before updating the user. Derive expiry
          // from the original payment timestamp so retries never extend it.
          // A cancelled transaction must never be reactivated by a replay.
          if (transactionStatus !== "cancelled") {
            const userObjectId = toObjectId(userId);
            if (!userObjectId) {
              console.error(`[webhook] Invalid userId in metadata: ${userId}`);
            } else {
              const expiresAt = new Date(transactionCreatedAt);
              expiresAt.setDate(expiresAt.getDate() + 365);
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
              console.log(`[webhook] Premium entitlement confirmed for user ${userId} (session ${session.id}).`);
            }
          }
        }
      } else if (event.type === "customer.subscription.deleted") {
        const subscription = event.data.object as Stripe.Subscription;
        if (isDbConnected()) {
          const transaction = await getCollection<TransactionDoc>("transactions").findOne({
            stripeSubscriptionId: subscription.id,
          });
          if (transaction) {
            await getCollection<TransactionDoc>("transactions").updateMany(
              { stripeSubscriptionId: subscription.id },
              { $set: { status: "cancelled" } },
            );
            const userObjectId = toObjectId(transaction.vendorId);
            if (userObjectId) {
              await getCollection<UserDoc>("users").updateOne(
                { _id: userObjectId },
                { $set: { subscriptionPlan: "free", subscriptionExpiresAt: null, updatedAt: new Date() } },
              );
            }
          }
        }
        console.log(`[webhook] Subscription ${subscription.id} was deleted.`);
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
