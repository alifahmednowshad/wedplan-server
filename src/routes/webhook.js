const express = require("express");

const { getCollection, isDbConnected } = require("../db");
const { toObjectId } = require("../utils");

const router = express.Router();

function getStripe() {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  const Stripe = require("stripe");
  return new Stripe(process.env.STRIPE_SECRET_KEY);
}

/**
 * POST /api/webhooks/stripe
 * Mounted with express.raw() BEFORE the JSON parser (see index.js).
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
  async (req, res, next) => {
    try {
      const stripe = getStripe();
      if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) {
        return res.status(503).json({
          error: "Payments unavailable",
          message: "Stripe webhook is not configured on this server.",
        });
      }

      let event;
      try {
        event = stripe.webhooks.constructEvent(
          req.body,
          req.headers["stripe-signature"],
          process.env.STRIPE_WEBHOOK_SECRET,
        );
      } catch (err) {
        console.error("[webhook] Signature verification failed:", err.message);
        return res.status(400).json({
          error: "Bad request",
          message: "Webhook signature verification failed.",
        });
      }

      if (event.type === "checkout.session.completed") {
        const session = event.data.object;
        const userId = session.metadata && session.metadata.userId;
        const plan = (session.metadata && session.metadata.plan) || "premium";

        if (!userId) {
          console.error("[webhook] checkout.session.completed without userId metadata.");
        } else if (!isDbConnected()) {
          console.error("[webhook] Database not connected; cannot record transaction.");
        } else {
          const transactions = getCollection("transactions");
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
              stripeSubscriptionId: session.subscription || null,
              status: "completed",
              createdAt: new Date(),
            });
          }

          const expiresAt = new Date();
          expiresAt.setDate(expiresAt.getDate() + 365);
          await getCollection("users").updateOne(
            { _id: toObjectId(userId) },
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
      } else {
        console.log(`[webhook] Ignored event type: ${event.type}`);
      }

      res.json({ received: true });
    } catch (err) {
      next(err);
    }
  },
);

module.exports = router;
