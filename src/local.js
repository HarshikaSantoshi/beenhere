import fs from "node:fs";
import path from "node:path";
import { HOME_DIR } from "./config.js";
import { ERROR_LINE, normalizeForMatch } from "./signature.js";

/**
 * Local memory: a file on this machine, no account needed. Matching is by the
 * words in the error (TF-IDF cosine similarity), which catches the common case:
 * the same error coming back with nearly the same text. Supermemory adds
 * meaning-based matching and sharing across machines and teammates.
 */

const STOP = new Set(
  "the a an and or of to in on at for is are was were be been it this that with from by as not no do did does we you i our your my why what how when which who use used using run running while error".split(" "),
);

export function localFile(namespace) {
  return path.join(HOME_DIR, `memory-${namespace}.jsonl`);
}

function readAll(namespace) {
  let raw = "";
  try {
    raw = fs.readFileSync(localFile(namespace), "utf8");
  } catch {
    return [];
  }
  const byId = new Map();
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      byId.set(entry.id, entry); // later lines win
    } catch {
      // skip a damaged line rather than lose the whole memory
    }
  }
  return [...byId.values()];
}

export function localCount(namespace) {
  return readAll(namespace).length;
}

export function localEntries(namespace) {
  return readAll(namespace);
}

export function rememberLocal(namespace, { id, content, metadata }) {
  fs.mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 });
  fs.appendFileSync(localFile(namespace), JSON.stringify({ id, content, metadata, at: Date.now() }) + "\n", { mode: 0o600 });
}

function tokens(text) {
  return (normalizeForMatch(text).toLowerCase().replace(/\[redacted:[a-z-]+\]/g, " ").match(/[a-z0-9_]+(?:[.'][a-z0-9_]+)*/g) ?? []).filter(
    (t) => t.length > 1 && !STOP.has(t) && !/^\d{1,3}$/.test(t),
  );
}

function vector(words, idf) {
  const tf = new Map();
  for (const w of words) tf.set(w, (tf.get(w) ?? 0) + 1);
  const v = new Map();
  let norm = 0;
  for (const [w, count] of tf) {
    const weight = (1 + Math.log(count)) * (idf.get(w) ?? 1);
    v.set(w, weight);
    norm += weight * weight;
  }
  return { v, norm: Math.sqrt(norm) || 1 };
}

/** Keep only the lines that look like errors (older memories saved some build chatter too). */
function errorLinesOf(text) {
  const lines = text.split("\n").filter((l) => ERROR_LINE.test(l));
  return lines.length ? lines.join("\n") : text;
}

export function recallLocal(namespace, query, { limit = 5, minScore = 0.25, kind } = {}) {
  const entries = readAll(namespace).filter((e) => !kind || e.metadata?.kind === kind);
  if (!entries.length) return [];
  // Fixes are matched on their error lines only; notes and commits on their full text.
  const docs = entries.map((e) => ({
    e,
    words: tokens(e.metadata?.signature ? errorLinesOf(e.metadata.signature) : e.content),
  }));
  const qWords = tokens(kind === "fix" ? errorLinesOf(query) : query);
  if (!qWords.length) return [];

  const df = new Map();
  for (const d of docs) for (const w of new Set(d.words)) df.set(w, (df.get(w) ?? 0) + 1);
  const n = docs.length;
  const idf = new Map();
  for (const [w, count] of df) idf.set(w, Math.log(1 + n / count));

  const q = vector(qWords, idf);
  const qSet = new Set(qWords);
  return docs
    .map((d) => {
      const dv = vector(d.words, idf);
      let dot = 0;
      for (const [w, weight] of q.v) dot += weight * (dv.v.get(w) ?? 0);
      const shared = new Set(d.words.filter((w) => qSet.has(w))).size;
      return { text: d.e.content, score: dot / (q.norm * dv.norm), shared };
    })
    .filter((r) => r.score >= minScore && r.shared >= Math.min(3, qSet.size))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ text, score }) => ({ text, score }));
}
