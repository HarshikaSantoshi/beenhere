import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const HOME_DIR = process.env.BEENHERE_HOME || path.join(os.homedir(), ".beenhere");
const CONFIG_FILE = path.join(HOME_DIR, "config.json");
const PENDING_FILE = path.join(HOME_DIR, "pending.json");
const PENDING_MAX_AGE_MS = 7 * 86_400_000;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
}

/** Namespaces: letters, numbers, dots, dashes, underscores. */
export function cleanNamespace(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
}

export function loadConfig() {
  const file = readJson(CONFIG_FILE, {});
  return {
    apiKey: process.env.SUPERMEMORY_API_KEY || file.apiKey || "",
    namespace: cleanNamespace(process.env.BEENHERE_NAMESPACE || file.namespace || "beenhere"),
    apiUrl: (process.env.BEENHERE_API_URL || file.apiUrl || "https://api.supermemory.ai").replace(/\/$/, ""),
    nudged: file.nudged === true,
    localSource: file.localSource ? cleanNamespace(file.localSource) : "",
  };
}

export function saveConfig(patch) {
  writeJson(CONFIG_FILE, { ...readJson(CONFIG_FILE, {}), ...patch });
  return CONFIG_FILE;
}

/** Failures waiting for a fix, keyed by folder + command. Stays on this machine. */
export function pendingKey(cwd, command) {
  return `${cwd}\u0000${command}`;
}

export function loadPending() {
  const all = readJson(PENDING_FILE, {});
  const now = Date.now();
  for (const [key, item] of Object.entries(all)) if (now - item.at > PENDING_MAX_AGE_MS) delete all[key];
  return all;
}

export function savePending(all) {
  writeJson(PENDING_FILE, all);
}
