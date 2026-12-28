const { ObjectId } = require("mongodb");

function isValidObjectId(id) {
  return typeof id === "string" && ObjectId.isValid(id);
}

function toObjectId(id) {
  if (!isValidObjectId(id)) return null;
  return new ObjectId(id);
}

/** Escape user input used inside a RegExp (search filters). */
function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Parse a positive integer query param with a default and a max cap. */
function parseLimit(value, fallback = 50, max = 100) {
  const n = Number.parseInt(value, 10);
  if (Number.isNaN(n) || n <= 0) return fallback;
  return Math.min(n, max);
}

/** Normalise an event date to YYYY-MM-DD, or null when invalid. */
function normalizeDate(value) {
  if (typeof value !== "string") return null;
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

module.exports = { isValidObjectId, toObjectId, escapeRegex, parseLimit, normalizeDate };
