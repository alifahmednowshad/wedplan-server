import { setServers } from "node:dns";
import { MongoClient, type Collection, type Db, type Document } from "mongodb";

// Use public DNS servers for MongoDB SRV resolution.
setServers(["8.8.8.8", "1.1.1.1"]);

const MONGODB_URI: string = process.env.MONGODB_URI || "";
const DB_NAME: string = process.env.MONGODB_DB || "wedplan";

let client: MongoClient | null = null;
let db: Db | null = null;
let connected = false;
let connectPromise: Promise<boolean> | null = null;

// Create ONE shared MongoClient and ONE database handle.
// Better Auth and application routes will use the same instance.
if (MONGODB_URI) {
  client = new MongoClient(MONGODB_URI);
  db = client.db(DB_NAME);
}

/**
 * Connect to MongoDB.
 * Returns true when connected, false otherwise.
 */
async function connectDb(): Promise<boolean> {
  if (connected && db) return true;
  if (connectPromise) return connectPromise;

  connectPromise = (async (): Promise<boolean> => {
    if (!MONGODB_URI || !client || !db) {
      console.warn("[db] MONGODB_URI is not configured.");
      return false;
    }

    try {
      await client.connect();
      await db.command({ ping: 1 });

      connected = true;

      console.log(`[db] Connected to MongoDB database "${DB_NAME}".`);

      return true;
    } catch (err) {
      connected = false;

      console.error("[db] MongoDB connection failed:", (err as Error).message);

      console.error(
        "[db] Server will keep running; /api/health reports degraded.",
      );

      return false;
    } finally {
      connectPromise = null;
    }
  })();

  return connectPromise;
}

/**
 * Returns the shared MongoDB database handle.
 */
function getDb(): Db {
  if (!db) {
    throw new Error("MongoDB is not configured. Set MONGODB_URI in .env");
  }

  return db;
}

function getCollection<T extends Document>(name: string): Collection<T> {
  return getDb().collection<T>(name);
}

function isDbConnected(): boolean {
  return connected;
}

async function closeDb(): Promise<void> {
  if (client) {
    await client.close().catch(() => undefined);
    client = null;
    db = null;
    connected = false;
  }
}

export { connectDb, getDb, getCollection, isDbConnected, closeDb };
