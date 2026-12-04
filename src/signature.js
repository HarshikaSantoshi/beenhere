import { redact } from "./redact.js";

export const ERROR_LINE =
  /(error|err!|exception|traceback|fatal|failed|failure|panic|cannot|could not|unable to|not found|undefined|denied|refused|timed? ?out|segmentation fault|\bE\d{3,}\b|TS\d{4})/i;
// Stack frames, carets, npm's "> script" echoes, and success/progress lines.
const NOISE = /^\s*(at |\^|~+\s*$|npm ERR! (A complete log|Log files)|> |[✓✔√▲]|\s*$)/;

const stripColor = (line) => line.replace(/\x1b\[[0-9;]*m/g, "").replace(/\s+$/, "");

/** For matching only: remove details that make the same error look different each time. */
export function normalizeForMatch(text) {
  return text
    .replace(/\b\d{4}-\d{2}-\d{2}[T ][\d:.]+Z?\b/g, "<time>")
    .replace(/\b0x[0-9a-f]{6,}\b/gi, "<addr>")
    .replace(/\b[0-9a-f]{12,}\b/gi, "<hash>")
    .replace(/:\d+:\d+\b/g, ":<line>")
    .replace(/\(\d+,\d+\)/g, "(<line>)")
    .replace(/, line \d+/g, ", line <n>");
}

/**
 * The first place in your own code the error points to, written as path:line:col
 * so terminals like VS Code make it clickable. Library and runtime internals are skipped.
 */
export function errorLocation(output) {
  const text = output.replace(/\x1b\[[0-9;]*m/g, "");
  const patterns = [
    /([A-Za-z]:)?([\w@./\\-]+\.[A-Za-z]{1,5})\((\d+),(\d+)\)/g, // TypeScript: file.ts(12,5)
    /File "([^"]+)", line (\d+)/g, // Python tracebacks
    /(?<![\w:/\\.])([A-Za-z]:)?([/\\]?(?:[\w@.-]+[/\\])*[\w@.-]+\.[A-Za-z]{1,5}):(\d+)(?::(\d+))?/g, // file.js:12:5
  ];
  const found = [];
  for (const pattern of patterns) {
    for (const m of text.matchAll(pattern)) {
      const isPython = pattern.source.startsWith("File");
      const file = isPython ? m[1] : `${m[1] ?? ""}${m[2]}`;
      const line = isPython ? m[2] : m[3];
      const col = isPython ? undefined : m[4];
      if (/node_modules|node:internal|site-packages|<frozen|^https?$/.test(file)) continue;
      found.push({ index: m.index ?? 0, where: col ? `${file}:${line}:${col}` : `${file}:${line}` });
    }
  }
  found.sort((a, b) => a.index - b.index);
  return found[0]?.where ?? "";
}

/**
 * Pull the part of a failed command's output that identifies the error:
 * the lines that look like errors, plus the last few lines, de-duplicated,
 * normalized, redacted, and capped in size.
 */
export function errorSignature(output, maxChars = 1200) {
  const lines = output.split(/\r?\n/).map(stripColor).filter((l) => l && !NOISE.test(l));
  const picked = [];
  const seen = new Set();
  const add = (line) => {
    const key = line.trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      picked.push(line.trim());
    }
  };
  for (const line of lines) if (ERROR_LINE.test(line)) add(line);
  // Only fall back to the last few lines when nothing looks like an error.
  if (!picked.length) for (const line of lines.slice(-6)) add(line);

  let text = redact(picked.slice(0, 25).join("\n"));
  if (text.length > maxChars) text = text.slice(0, maxChars);
  return text;
}
