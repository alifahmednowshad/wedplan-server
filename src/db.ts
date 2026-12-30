import { setServers } from "node:dns";
import { MongoClient, type Collection, type Db, type Document } from "mongodb";

const MONGODB_URI = process.env.MONGODB_URI || "";
const DB_NAME = process.env.MONGODB_DB || "wedplan";

// Optional workaround for environments whose default DNS resolver refuses SRV
// lookups. Example: MONGODB_DNS_SERVERS=8.8.8.8,1.1.1.1
const dnsServers = (process.env.MONGODB_DNS_SERVERS || "")
  .split(",")
  .map((server) => server.trim())
  .filter(Boolean);
if (dnsServers.length > 0) {
  try {
    setServers(dnsServers);
    console.log(`[db] Using configured DNS servers: ${dnsServers.join(", ")}`);
  } catch (error) {
    console.warn("[db] Could not configure DNS servers:", (error as Error).message);
  }
}

let client: MongoClient | null = null;
let db: Db | null = null;
let connected = false;
let connectPromise: Promise<boolean> | null = null;

/** Create one shared client/database handle for both Better Auth and API routes. */
function ensureDbHandle(): Db {
  if (!MONGODB_URI) {
    throw new Error("MONGODB_URI is not set.");
  }
  if (!client) {
    client = new MongoClient(MONGODB_URI, {
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
    });
    db = client.db(DB_NAME);
  }
  if (!db) db = client.db(DB_NAME);
  return db;
}

/** Connect the same MongoClient used by Better Auth and all API routes. */
async function connectDb(): Promise<boolean> {
  if (connected && db) return true;
  if (connectPromise) return connectPromise;

  connectPromise = (async (): Promise<boolean> => {
    if (!MONGODB_URI) {
      console.warn("[db] MONGODB_URI is not set — running without a database.");
      return false;
    }
    try {
      ensureDbHandle();
      await client!.connect();
      await db!.command({ ping: 1 });
      connected = true;
      console.log(`[db] Connected to MongoDB database "${DB_NAME}".`);

      // Enforce idempotency and prevent two customers from booking the same
      // service/date concurrently while the booking is still active.
      try {
        await db!.collection("transactions").createIndex(
          { stripeSessionId: 1 },
          { unique: true, name: "uniq_stripe_session_id" },
        );
      } catch (indexError) {
        console.error("[db] Could not ensure Stripe transaction index:", (indexError as Error).message);
      }
      try {
        await db!.collection("bookings").createIndex(
          { serviceId: 1, eventDate: 1 },
          {
            unique: true,
            name: "uniq_active_service_event_date",
            partialFilterExpression: { status: { $in: ["pending", "accepted"] } },
          },
        );
      } catch (indexError) {
        console.error("[db] Could not ensure active-booking uniqueness index:", (indexError as Error).message);
      }
      return true;
    } catch (err) {
      connected = false;
      console.error("[db] MongoDB connection failed:", (err as Error).message);
      console.error("[db] Server will keep running; /api/health reports degraded.");
      return false;
    } finally {
      connectPromise = null;
    }
  })();
  return connectPromise;
}

/** Returns the shared Db handle. Operations require connectDb() to succeed first. */
function getDb(): Db {
  return ensureDbHandle();
}

function getCollection<T extends Document>(name: string): Collection<T> {
  return getDb().collection<T>(name);
}

function isDbConnected(): boolean {
  return connected;
}

async function closeDb(): Promise<void> {
  if (client) await client.close().catch(() => undefined);
  client = null;
  db = null;
  connected = false;
}

export { connectDb, getDb, getCollection, isDbConnected, closeDb };
