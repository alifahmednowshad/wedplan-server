require("dotenv").config();

const express = require("express");
const cors = require("cors");
const { toNodeHandler } = require("better-auth/node");

const { connectDb, isDbConnected } = require("./src/db");
const { auth } = require("./src/auth");
const { issueToken } = require("./src/middleware/auth");
const serviceRoutes = require("./src/routes/services");
const bookingRoutes = require("./src/routes/bookings");
const adminRoutes = require("./src/routes/admin");
const profileRoutes = require("./src/routes/profile");
const statsRoutes = require("./src/routes/stats");
const paymentRoutes = require("./src/routes/payments");
const webhookRoutes = require("./src/routes/webhook");

const PORT = Number.parseInt(process.env.PORT, 10) || 5000;
const CLIENT_URL = process.env.CLIENT_URL || "http://localhost:3000";

const app = express();

// CORS: allow the client origin, with credentials (cookies) for Better Auth.
app.use(
  cors({
    origin: CLIENT_URL,
    credentials: true,
  }),
);

// Stripe webhook — mounted BEFORE express.json() with a raw body parser,
// because Stripe's signature verification needs the untouched raw body.
app.use("/api/webhooks", webhookRoutes);

// Exchange a Better Auth session for a JWT. Registered BEFORE the
// Better Auth catch-all mount so /api/auth/token is not swallowed by it.
app.post("/api/auth/token", issueToken);

// Better Auth handler — mounted BEFORE express.json() so it can read the
// raw request body itself. Handles /api/auth/sign-up, /sign-in, /sign-out,
// /session, /callback/google, etc.
app.use("/api/auth", toNodeHandler(auth));

// JSON body parser for the rest of the API.
app.use(express.json({ limit: "1mb" }));

// API routes.
app.use("/api/services", serviceRoutes.router);
app.use("/api/vendor", serviceRoutes.vendorRouter);
app.use("/api/bookings", bookingRoutes.router);
app.use("/api/vendor", bookingRoutes.vendorRouter);
app.use("/api/admin", adminRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api", statsRoutes);
app.use("/api/payments", paymentRoutes);

// Health check — must work even without MongoDB.
// Reports "degraded" instead of crashing when the database is down.
app.get("/api/health", (req, res) => {
  const dbOk = isDbConnected();
  res.status(200).json({
    status: dbOk ? "ok" : "degraded",
    db: dbOk ? "connected" : "disconnected",
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

// 404 for unknown API routes.
app.use("/api", (req, res) => {
  res.status(404).json({ error: "Not found", message: "API route does not exist." });
});

// Central error handler.
app.use((err, req, res, next) => {
  console.error("[error]", err);
  const status = err.status || 500;
  res.status(status).json({
    error: status >= 500 ? "Internal server error" : err.message,
    message: err.message || "Something went wrong.",
  });
});

// Try to connect to MongoDB in the background; the server starts
// regardless so /api/health can report the real state.
connectDb().catch((err) => {
  console.error("[db] Initial connection attempt failed:", err.message);
});

app.listen(PORT, () => {
  console.log(`[server] WedPlan API listening on http://localhost:${PORT}`);
  console.log(`[server] Client origin allowed: ${CLIENT_URL}`);
});
