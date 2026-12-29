import "dotenv/config";

import { connectDb, getCollection, closeDb } from "../src/db";
import type { UserDoc } from "../src/types";

/**
 * Promote any existing user to admin.
 *
 * Usage: npm run promote -- <email>
 *   (or: npx tsx scripts/promote.ts <email>)
 */
async function main(): Promise<void> {
  const email = process.argv[2];
  if (!email) {
    console.error("Usage: npm run promote -- <email>");
    process.exit(1);
  }

  const ok = await connectDb();
  if (!ok) {
    console.error("[promote] Cannot promote: the database is not connected. Check MONGODB_URI.");
    process.exit(1);
  }

  const users = getCollection<UserDoc>("users");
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

void main();
