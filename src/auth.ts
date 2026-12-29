import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { getDb } from "./db";

const PORT: number = Number.parseInt(process.env.PORT || "", 10) || 5000;
const SERVER_URL: string = process.env.SERVER_URL || `http://localhost:${PORT}`;
const CLIENT_URL: string = process.env.CLIENT_URL || "http://localhost:3000";

if (!process.env.BETTER_AUTH_SECRET) {
  console.warn(
    "[auth] BETTER_AUTH_SECRET is not set — using a dev placeholder. Set a real secret in .env for production.",
  );
}

// Google sign-in is enabled only when both credentials are configured.
const socialProviders: { google?: { clientId: string; clientSecret: string } } = {};
if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  socialProviders.google = {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
  };
  console.log("[auth] Google sign-in enabled.");
} else {
  console.log("[auth] Google credentials not set — email + password only.");
}

const auth = betterAuth({
  database: mongodbAdapter(getDb()),
  secret: process.env.BETTER_AUTH_SECRET || "dev-secret-change-me-in-production",
  baseURL: SERVER_URL,
  trustedOrigins: [CLIENT_URL],
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
  },
  socialProviders,
  user: {
    // Store Better Auth users in the app's "users" collection so the
    // role / subscription / blocked fields live on the same document.
    modelName: "users",
    additionalFields: {
      role: {
        type: "string",
        required: false,
        defaultValue: "customer",
        input: true,
      },
      businessName: {
        type: "string",
        required: false,
        input: true,
      },
      isBlocked: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
      },
      subscriptionPlan: {
        type: "string",
        required: false,
        defaultValue: "free",
        input: false,
      },
      subscriptionExpiresAt: {
        type: "date",
        required: false,
        input: false,
      },
    },
  },
  databaseHooks: {
    user: {
      create: {
        // Public registration can never create an admin. Anyone who sends
        // role=admin is silently downgraded to customer.
        // NOTE: the hook's user type comes from Better Auth internals and
        // does not expose the additional `role` field, so it is typed
        // loosely here; the downgrade logic itself is fully preserved.
        before: async (user: { role?: string } & Record<string, unknown>) => {
          if (user.role === "admin") {
            return { data: { ...user, role: "customer" } };
          }
          return { data: user };
        },
      },
    },
  },
});

export { auth };
