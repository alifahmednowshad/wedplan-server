require("dotenv").config();

const { connectDb, getCollection, closeDb } = require("../src/db");
const { auth } = require("../src/auth");

const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "admin@wedplan.com";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "Admin123";

/**
 * Seed the admin account.
 * Signs up via Better Auth (auth.api.signUpEmail) and then sets
 * role=admin directly in the users collection. If the account already
 * exists, only the role is ensured — nothing is overwritten.
 *
 * Usage: npm run seed
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run seed
 */
async function main() {
  const ok = await connectDb();
  if (!ok) {
    console.error("[seed] Cannot seed: the database is not connected. Check MONGODB_URI.");
    process.exit(1);
  }

  const users = getCollection("users");
  const existing = await users.findOne({ email: ADMIN_EMAIL });

  if (existing) {
    if (existing.role !== "admin") {
      await users.updateOne(
        { _id: existing._id },
        { $set: { role: "admin", updatedAt: new Date() } },
      );
      console.log(`[seed] Existing user ${ADMIN_EMAIL} promoted to admin.`);
    } else {
      console.log(`[seed] Admin ${ADMIN_EMAIL} already exists — role confirmed.`);
    }
    await closeDb();
    return;
  }

  try {
    const result = await auth.api.signUpEmail({
      body: {
        email: ADMIN_EMAIL,
        password: ADMIN_PASSWORD,
        name: "Admin",
      },
    });
    if (!result || !result.user) {
      throw new Error("signUpEmail did not return a user.");
    }
    await users.updateOne(
      { _id: result.user.id },
      { $set: { role: "admin", updatedAt: new Date() } },
    );
    console.log(`[seed] Admin account created: ${ADMIN_EMAIL}`);
  } catch (err) {
    console.error("[seed] Failed to create admin:", err.message);
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}

main();
