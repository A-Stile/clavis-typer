import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";

const STORE_NAME = "clavis";
const DB_KEY = "state/clavis.json";

function conflictError() {
  const error = new Error("database write conflict");
  error.code = "DB_CONFLICT";
  return error;
}

export function createBlobStorage() {
  let store = null;

  function client() {
    if (!store) {
      store = getStore({ name: STORE_NAME, consistency: "strong" });
    }
    return store;
  }

  return {
    async loadDb() {
      const entry = await client().getWithMetadata(DB_KEY, {
        consistency: "strong",
        type: "json",
      });
      if (!entry) return { db: null, etag: null };
      return { db: entry.data, etag: entry.etag || null };
    },

    async saveDb(next, etag) {
      const result = etag
        ? await client().setJSON(DB_KEY, next, { onlyIfMatch: etag })
        : await client().setJSON(DB_KEY, next, { onlyIfNew: true });
      if (!result.modified) throw conflictError();
      return { etag: result.etag || null };
    },

    async getSession(token) {
      const session = await client().get(`sessions/${token}`, {
        consistency: "strong",
        type: "json",
      });
      if (!session) return null;
      if (session.expiresAt < Date.now()) {
        await client().delete(`sessions/${token}`);
        return null;
      }
      return session;
    },

    async setSession(token, session) {
      await client().setJSON(`sessions/${token}`, session);
    },

    async deleteSession(token) {
      await client().delete(`sessions/${token}`);
    },

    async rateLimit(key, max, windowMs) {
      const now = Date.now();
      const hashed = createHash("sha256").update(key).digest("hex");
      const blobKey = `rate/${hashed}`;
      const record = await client().get(blobKey, { type: "json" });
      if (!record || record.resetAt < now) {
        await client().setJSON(blobKey, { count: 1, resetAt: now + windowMs });
        return true;
      }
      if (record.count >= max) return false;
      await client().setJSON(blobKey, { count: record.count + 1, resetAt: record.resetAt });
      return true;
    },
  };
}
