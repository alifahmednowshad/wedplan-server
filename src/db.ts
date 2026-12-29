import { MongoClient, type Collection, type Db, type Document } from "mongodb";

const MONGODB_URI: string = process.env.MONGODB_URI || "";
const DB_NAME: string = process.env.MONGODB_DB || "wedplan";

let client: MongoClient | null = null;
let db: Db | null = null;
let connected = false;
let connectPromise: Promise<boolean> | null = null;

/**
 * Connect to MongoDB. Never throws on failure: the server must be able to
 * start (and answer /api/health with "degraded") even without a database.
 * Returns true when connected, false otherwise.
 */
async function connectDb(): Promise<boolean> {
  if (connected && db) return true;
  if (connectPromise) return connectPromise;

  connectPromise = (async (): Promise<boolean> => {
    if (!MONGODB_URI) {
      console.warn("[db] MONGODB_URI is not set — running without a database.");
      return false;
    }
    try {
      client = new MongoClient(MONGODB_URI);
      await client.connect();
      db = client.db(DB_NAME);
      await db.command({ ping: 1 });
      connected = true;
      console.log(`[db] Connected to MongoDB database "${DB_NAME}".`);
      return true;
    } catch (err) {
      connected = false;
      db = null;
      console.error("[db] MongoDB connection failed:", (err as Error).message);
      console.error("[db] Server will keep running; /api/health reports degraded.");
      return false;
    } finally {
      connectPromise = null;
    }
  })();

  return connectPromise;
}

/** The database handle. Safe to call before connecting; operations on it
 *  will fail until a connection exists, so routes must check isDbConnected()
 *  (or handle the error) first. */
function getDb(): Db {
  if (!db) {
    client = new MongoClient(MONGODB_URI || "mongodb://127.0.0.1:27017/wedplan");
    db = client.db(DB_NAME);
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
