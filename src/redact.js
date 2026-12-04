import os from "node:os";

/**
 * Strip secrets from text before it leaves the machine. Errors and build logs
 * leak more than people expect: tokens in URLs, keys in env dumps, connection
 * strings with passwords. Each match becomes [redacted:<kind>] so the rest of
 * the line stays searchable.
 */
const RULES = [
  ["private-key", /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g],
  ["url-credentials", /\b([a-z][a-z0-9+.-]*:\/\/)[^\s:/@]+:[^\s@/]+@/gi],
  ["jwt", /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g],
  ["bearer", /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{12,}/gi],
  ["aws-key", /\b(AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ["github-token", /\b(ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}\b/g],
  ["openai-style-key", /\bsk-[A-Za-z0-9_-]{16,}\b/g],
  ["slack-token", /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g],
  ["google-key", /\bAIza[0-9A-Za-z_-]{30,}\b/g],
  ["npm-token", /\bnpm_[A-Za-z0-9]{30,}\b/g],
  ["stripe-key", /\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{16,}\b/g],
  // name=value / name: value where the name looks secret
  [
    "secret-assignment",
    /\b([A-Za-z0-9_.-]*(?:secret|token|passw(?:or)?d|pwd|api[_-]?key|access[_-]?key|private[_-]?key|auth|credential|session)[A-Za-z0-9_.-]*)(\s*[:=]\s*)(["']?)[^\s"',;]{6,}\3/gi,
  ],
];

export function redact(text) {
  let out = text;
  for (const [kind, pattern] of RULES) {
    out = out.replace(pattern, (match, ...groups) => {
      if (kind === "url-credentials") return `${groups[0]}[redacted:${kind}]@`;
      if (kind === "bearer") return `${groups[0]} [redacted:${kind}]`;
      if (kind === "secret-assignment") return `${groups[0]}${groups[1]}[redacted:${kind}]`;
      return `[redacted:${kind}]`;
    });
  }
  // Your username shows up in every path; replace the home folder with ~.
  const home = os.homedir();
  if (home && home.length > 3) out = out.split(home).join("~");
  return out;
}
