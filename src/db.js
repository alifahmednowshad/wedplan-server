const { MongoClient } = require("mongodb");

const MONGODB_URI = process.env.MONGODB_URI || "";
const DB_NAME = process.env.MONGODB_DB || "wedplan";

let client = null;
let db = null;
let connected = false;
let connectPromise = null;

/**
 * Connect to MongoDB. Never throws on failure: the server must be able to
 * start (and answer /api/health with "degraded") even without a database.
 * Returns true when connected, false otherwise.
 */
async function connectDb() {
  if (connected && db) return true;
  if (connectPromise) return connectPromise;

  connectPromise = (async () => {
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
      console.error("[db] MongoDB connection failed:", err.message);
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
function getDb() {
  if (!client) {
    client = new MongoClient(
      MONGODB_URI || "mongodb://127.0.0.1:27017/wedplan",
    );
    db = client.db(DB_NAME);
  }
  return db;
}

function getCollection(name) {
  return getDb().collection(name);
}

function isDbConnected() {
  return connected;
}

async function closeDb() {
  if (client) {
    await client.close().catch(() => {});
    client = null;
    db = null;
    connected = false;
  }
}

module.exports = { connectDb, getDb, getCollection, isDbConnected, closeDb };
