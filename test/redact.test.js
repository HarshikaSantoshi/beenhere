import { test } from "node:test";
import assert from "node:assert/strict";
import { redact } from "../src/redact.js";
import { errorLocation, errorSignature, normalizeForMatch } from "../src/signature.js";

test("redacts common secrets", () => {
  const input = [
    "Authorization: Bearer abcdefghijklmnop1234",
    "DATABASE_URL=postgres://admin:hunter2pass@db.example.com:5432/app",
    "export OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuv",
    "token=ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    "AKIAABCDEFGHIJKLMNOP",
    "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    "STRIPE=sk_test_abcdefghijklmnop12345",
  ].join("\n");
  const out = redact(input);
  for (const secret of ["abcdefghijklmnop1234", "hunter2pass", "sk-proj-abcdef", "ghp_abcdef", "AKIAABCD", "dozjgNry", "sk_test_abcdef"]) {
    assert.ok(!out.includes(secret), `leaked: ${secret}\n${out}`);
  }
  assert.match(out, /postgres:\/\/\[redacted:url-credentials\]@db\.example\.com/);
});

test("keeps ordinary error text", () => {
  const out = redact("Error: Cannot find module './handler' from /app/index.js");
  assert.equal(out, "Error: Cannot find module './handler' from /app/index.js");
});

test("signature picks error lines, keeps locations, and skips noise", () => {
  const output = [
    "> build",
    "compiling 42 files...",
    "src/app.ts:12:5 - error TS2339: Property 'eq' does not exist on type 'IndexRange'.",
    "    at Object.<anonymous> (/x/y.js:1:1)",
    "Found 1 error in src/app.ts:12",
  ].join("\n");
  const sig = errorSignature(output);
  assert.match(sig, /TS2339/);
  assert.match(sig, /src\/app\.ts:12:5/, "the saved error keeps its line number");
  assert.ok(!sig.includes("at Object.<anonymous>"));
  assert.ok(!sig.includes("compiling 42 files"), "progress lines are skipped");
});

test("line numbers are ignored only for matching", () => {
  assert.equal(normalizeForMatch("a.ts(1,13) b.js:12:5"), "a.ts(<line>) b.js:<line>");
});

test("finds the error location in your code, not in libraries or URLs", () => {
  assert.equal(errorLocation("src/time.ts(1,13): error TS2304"), "src/time.ts:1:13");
  assert.equal(errorLocation("at x (/app/node_modules/r/x.js:5:1)\n    at App (src/List.tsx:14:22)"), "src/List.tsx:14:22");
  assert.equal(errorLocation('  File "app/handler.py", line 42, in main'), "app/handler.py:42");
  assert.equal(errorLocation("fetch https://cdn.example.com/lib/app.js:10:2 failed"), "");
});
