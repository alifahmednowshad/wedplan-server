import { ObjectId } from "mongodb";

function isValidObjectId(id: unknown): id is string {
  return typeof id === "string" && ObjectId.isValid(id);
}

function toObjectId(id: unknown): ObjectId | null {
  if (!isValidObjectId(id)) return null;
  return new ObjectId(id);
}

/** Escape user input used inside a RegExp (search filters). */
function escapeRegex(str: string): string {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Parse a positive integer query param with a default and a max cap. */
function parseLimit(value: unknown, fallback = 50, max = 100): number {
  const n = Number.parseInt(String(value), 10);
  if (Number.isNaN(n) || n <= 0) return fallback;
  return Math.min(n, max);
}

/** Normalise an event date to YYYY-MM-DD, or null when invalid. */
function normalizeDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const normalized = `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(`${normalized}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== normalized) return null;
  return normalized;
}

export { isValidObjectId, toObjectId, escapeRegex, parseLimit, normalizeDate };
