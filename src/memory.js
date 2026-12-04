import { createHash } from "node:crypto";
import { recallLocal, rememberLocal } from "./local.js";

/**
 * Tiny client for Supermemory's v5 API: add a document to a namespace, and
 * search a namespace. Raw fetch, no SDK, so the package has zero dependencies.
 */

export class MemoryError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function idFor(...parts) {
  return createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 32);
}

async function call(config, path, body) {
  if (!config.apiKey) throw new MemoryError("No Supermemory API key. Run `beenhere setup` first.", 0);
  let res;
  try {
    res = await fetch(`${config.apiUrl}/ns/${encodeURIComponent(config.namespace)}/${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new MemoryError("Couldn't reach Supermemory. Check your connection.", 0);
  }
  if (res.status === 401 || res.status === 403) throw new MemoryError("Supermemory rejected the API key. Run `beenhere setup` again.", res.status);
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new MemoryError(`Supermemory returned ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`, res.status);
  }
  return res.status === 204 ? {} : res.json();
}

/** Where memories go: Supermemory when a key is set, otherwise a local file. */
export function backend(config) {
  return config.apiKey ? "supermemory" : "local";
}

export async function remember(config, doc) {
  if (!config.apiKey) return rememberLocal(config.namespace, doc);
  return rememberCloud(config, doc);
}

export async function recall(config, query, options = {}) {
  if (!config.apiKey) return recallLocal(config.namespace, query, options);
  return recallCloud(config, query, options);
}

export async function rememberCloud(config, { id, content, metadata }) {
  try {
    return await call(config, "document", { id, content, metadata });
  } catch (e) {
    // If this account rejects custom metadata, the content alone still carries everything.
    if (e instanceof MemoryError && e.status === 400 && metadata) return call(config, "document", { id, content });
    throw e;
  }
}

/** Pull readable text out of a v5 result, which may hold a memory, a chunk, or both. */
function textOf(result) {
  for (const part of [result.memory, result.chunk]) {
    if (!part) continue;
    if (typeof part === "string") return part;
    for (const key of ["memory", "content", "text"]) if (typeof part[key] === "string") return part[key];
  }
  for (const key of ["memory", "content", "text"]) if (typeof result[key] === "string") return result[key];
  const doc = result.included?.document;
  if (doc && typeof doc.content === "string") return doc.content;
  return "";
}

async function recallCloud(config, query, { limit = 5, threshold } = {}) {
  // Supermemory matches by meaning, so the error text alone is enough to find related fixes.
  const body = { query: query.slice(0, 1500), limit, searchMode: "hybrid" };
  if (threshold !== undefined) body.threshold = threshold;
  const data = await call(config, "search", body);
  const results = Array.isArray(data.results) ? data.results : [];
  const seen = new Set();
  const out = [];
  for (const r of results) {
    const text = textOf(r).trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push({ text, score: typeof r.score === "number" ? r.score : typeof r.similarity === "number" ? r.similarity : null });
  }
  return out;
}
