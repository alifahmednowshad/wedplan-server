require("dotenv").config();

const { connectDb, getCollection, closeDb } = require("../src/db");

/**
 * Promote any existing user to admin.
 *
 * Usage: node scripts/promote.js <email>
 */
async function main() {
  const email = process.argv[2];
  if (!email) {
    console.error("Usage: node scripts/promote.js <email>");
    process.exit(1);
  }

  const ok = await connectDb();
  if (!ok) {
    console.error("[promote] Cannot promote: the database is not connected. Check MONGODB_URI.");
    process.exit(1);
  }

  const users = getCollection("users");
  const user = await users.findOne({ email });
  if (!user) {
    console.error(`[promote] No user found with email ${email}.`);
    await closeDb();
    process.exit(1);
  }

  await users.updateOne(
    { _id: user._id },
    { $set: { role: "admin", updatedAt: new Date() } },
  );
  console.log(`[promote] ${email} is now an admin.`);
  await closeDb();
}

main();
