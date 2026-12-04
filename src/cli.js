import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import readline from "node:readline";
import { cleanNamespace, loadConfig, loadPending, pendingKey, saveConfig, savePending } from "./config.js";
import { localCount, localEntries, localFile } from "./local.js";
import { MemoryError, backend, idFor, recall, remember, rememberCloud } from "./memory.js";
import { redact } from "./redact.js";
import { errorLocation, errorSignature, normalizeForMatch } from "./signature.js";

const tty = process.stderr.isTTY;
const color = (code) => (text) => (tty ? `\x1b[${code}m${text}\x1b[0m` : text);
const dim = color("2");
const bold = color("1");
const amber = color("33");
const green = color("32");
const red = color("31");
const tag = amber("beenhere");

// beenhere's own messages go to stderr, so they never mix into piped command output.
const say = (...lines) => process.stderr.write(lines.join("\n") + "\n");

function git(args, cwd = process.cwd()) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

function projectName(cwd = process.cwd()) {
  return path.basename(git(["rev-parse", "--show-toplevel"], cwd) || cwd);
}

function ask(question) {
  if (!process.stdin.isTTY) return Promise.resolve("");
  process.stderr.write(question);
  // terminal: false keeps readline from redrawing the line, which leaves stray text in some Windows consoles.
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  return new Promise((resolve) => {
    rl.once("line", (answer) => {
      rl.close();
      resolve(answer.trim());
    });
    rl.once("close", () => resolve(""));
  });
}

/** Windows Command Prompt sends Ctrl+V to raw-mode programs as a key, not as pasted text. */
function readClipboard() {
  try {
    if (process.platform === "win32") {
      return execFileSync("powershell", ["-NoProfile", "-Command", "Get-Clipboard"], { encoding: "utf8" }).trim();
    }
    if (process.platform === "darwin") return execFileSync("pbpaste", { encoding: "utf8" }).trim();
  } catch {
    // fall through: the person can still right-click paste or type it
  }
  return "";
}

/** Read a secret without echoing it (falls back to a normal prompt when not interactive). */
function askHidden(question) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") return ask(question);
  return new Promise((resolve) => {
    process.stderr.write(question);
    const stdin = process.stdin;
    let value = "";
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stderr.write("\n");
          resolve(value.trim());
          return;
        }
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          process.stderr.write("\n");
          process.exit(130);
        }
        if (ch === "\u0016") {
          const pasted = readClipboard().replace(/\s+/g, "");
          value += pasted;
          process.stderr.write("*".repeat(pasted.length));
        } else if (ch === "\u007f" || ch === "\b") {
          if (value.length) {
            value = value.slice(0, -1);
            process.stderr.write("\b \b");
          }
        } else if (ch >= " ") {
          value += ch;
          process.stderr.write("*");
        }
      }
    };
    stdin.on("data", onData);
  });
}

function openInBrowser(url) {
  const [cmd, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
    return true;
  } catch {
    return false;
  }
}

/** A sensible default memory name: the GitHub org for team repos, otherwise your username. */
function suggestedNamespace(current) {
  if (current && current !== "beenhere") return current;
  const remote = git(["remote", "get-url", "origin"]);
  const org = remote.match(/[:/]([^/:]+)\/[^/]+?(?:\.git)?$/)?.[1];
  if (org) return cleanNamespace(org);
  return cleanNamespace(process.env.USER || process.env.USERNAME || "beenhere") || "beenhere";
}

/** Lead with what matters: the fix itself, then where it came from. Works whether line breaks survived or not. */
function showMatches(matches) {
  matches.forEach((m, i) => {
    const n = bold(`${i + 1}.`);
    const text = m.text.trim();
    const fixAt = text.lastIndexOf("Fix:");
    if (fixAt !== -1) {
      const fix = text.slice(fixAt + 4).trim();
      const header = text.slice(0, fixAt).replace(/\s+/g, " ").trim();
      const where = header.match(/^(Error in .+? while running `[^`]+`)/)?.[1] ?? "";
      const pastAt = header.match(/\bAt: (\S+)/)?.[1] ?? "";
      const rest = header.slice(where.length).replace(/^:\s*/, "").replace(/\s*\bAt: \S+/, "");
      const firstError = (rest.match(/^.*?\.(?=\s|$)/)?.[0] ?? rest).slice(0, 140);
      const lines = [`  ${n} ${green("Fix:")} ${fix}`];
      if (where) lines.push(`     ${dim(pastAt ? `${where}, at ${pastAt}` : where)}`);
      if (firstError) lines.push(`     ${dim(firstError)}`);
      say(...lines);
      return;
    }
    // Put "Context:" back on its own line if the line breaks were flattened.
    const lines = text.replace(/\s+Context: /, "\nContext: ").split("\n");
    say(`  ${n} ${lines[0].slice(0, 300)}`, ...lines.slice(1, 4).map((l) => `     ${dim(l)}`));
  });
}

function reportError(e) {
  say(`${tag} ${red(e instanceof MemoryError ? e.message : "Something went wrong talking to Supermemory.")}`);
}

// ---------------------------------------------------------------------------

/** One tip, once: after a few local fixes, mention that memories can follow you and your team. */
function maybeNudge(config) {
  if (config.apiKey || config.nudged || localCount(config.namespace) < 2) return; // the fix being saved makes 3
  saveConfig({ nudged: true });
  process.on("exit", () =>
    say(dim(`${"beenhere"} tip: you've saved a few fixes. Want them on all your machines, or shared with your team? Run: beenhere setup`)),
  );
}

async function saveFix(config, item, fix) {
  const at = item.location ? `\nAt: ${item.location}` : "";
  const content = `Error in ${item.project} while running \`${item.command}\`:\n${item.signature}${at}\n\nFix: ${redact(fix)}`;
  await remember(config, {
    id: idFor("fix", item.project, item.command, item.signature, fix),
    content,
    metadata: {
      kind: "fix",
      project: item.project,
      command: item.command.slice(0, 200),
      signature: item.signature,
      ...(item.location ? { location: item.location } : {}),
    },
  });
}

async function run(args) {
  const command = args.join(" ").trim();
  if (!command) return usage(1);
  const config = loadConfig();
  const cwd = process.cwd();

  const MAX = 200_000;
  let output = "";
  const keep = (chunk) => {
    output += chunk.toString();
    if (output.length > MAX) output = output.slice(-MAX);
  };

  const env = { ...process.env };
  if (process.stdout.isTTY && !env.NO_COLOR) env.FORCE_COLOR = env.FORCE_COLOR || "1"; // keep the command's colors
  const child = spawn(command, { shell: true, cwd, env, stdio: ["inherit", "pipe", "pipe"] });
  child.stdout.on("data", (d) => (process.stdout.write(d), keep(d)));
  child.stderr.on("data", (d) => (process.stderr.write(d), keep(d)));
  const forward = (signal) => child.kill(signal);
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);

  const code = await new Promise((resolve) => {
    child.on("error", () => resolve(127));
    child.on("close", (c, signal) => resolve(c ?? (signal ? 130 : 1)));
  });
  process.off("SIGINT", forward);
  process.off("SIGTERM", forward);

  const key = pendingKey(cwd, command);
  const pending = loadPending();

  if (code !== 0) {
    const signature = errorSignature(output) || redact(output.trim().split("\n").slice(-5).join("\n"));
    const location = redact(errorLocation(output));
    pending[key] = { command, signature, location, project: projectName(cwd), cwd, at: Date.now() };
    savePending(pending);

    try {
      // Match on the error alone: the command and folder would make unrelated errors look alike.
      const matches = await recall(config, normalizeForMatch(signature), { limit: 3, kind: "fix" });
      say("");
      if (location) say(`${tag} This error is at ${bold(location)}`);
      if (matches.length) {
        say(`${tag} ${bold("You've been here before.")} Closest past fixes:`);
        showMatches(matches);
        say(dim(`  Fix it, rerun with beenhere, and it'll ask what worked.`));
      } else {
        say(`${tag} New one. Once it passes again, beenhere will ask what fixed it.`);
      }
    } catch (e) {
      reportError(e);
    }
    return code;
  }

  // Success: if this exact command was failing here, capture what fixed it.
  const item = pending[key];
  if (item) {
    delete pending[key];
    savePending(pending);
    const firstLine = item.signature.split("\n")[0] ?? "";
    say("", `${tag} ${green("It passes now.")} Earlier it failed with:`, `  ${dim(firstLine.slice(0, 160))}`);
    const fix = await ask(`${tag} What fixed it? (one line, Enter to skip) `);
    if (fix) {
      try {
        await saveFix(config, item, fix);
        maybeNudge(config);
        say(
          `${tag} ${green("Saved.")} ${
            backend(config) === "local"
              ? "Next time you hit it on this machine, you'll see your fix."
              : "Next time anyone on this memory hits it, they'll see your fix."
          }`,
        );
      } catch (e) {
        reportError(e);
      }
    } else if (!process.stdin.isTTY) {
      pending[key] = item; // non-interactive: keep it for `beenhere fix`
      savePending(pending);
      say(`${tag} Save it with: beenhere fix "what worked"`);
    }
  }
  return code;
}

async function fix(args) {
  const text = args.join(" ").trim();
  if (!text) return usage(1);
  const config = loadConfig();
  const cwd = process.cwd();
  const pending = loadPending();
  const here = Object.entries(pending)
    .filter(([, item]) => item.cwd === cwd)
    .sort((a, b) => b[1].at - a[1].at)[0];
  if (!here) {
    say(`${tag} No recent failure in this folder. Run the command with \`beenhere run\` first.`);
    return 1;
  }
  const [key, item] = here;
  try {
    maybeNudge(config);
    await saveFix(config, item, text);
    delete pending[key];
    savePending(pending);
    say(`${tag} ${green("Saved")} the fix for \`${item.command}\`.`);
    return 0;
  } catch (e) {
    reportError(e);
    return 1;
  }
}

async function note(args) {
  const text = args.join(" ").trim();
  if (!text) return usage(1);
  const config = loadConfig();
  const project = projectName();
  const date = new Date().toISOString().slice(0, 10);
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
  const lastCommit = git(["log", "-1", "--pretty=%s"]);
  const context = [branch && `branch ${branch}`, lastCommit && `last commit "${lastCommit}"`].filter(Boolean).join(", ");
  const content = `Decision in ${project} (${date}): ${redact(text)}${context ? `\nContext: ${redact(context)}` : ""}`;
  try {
    await remember(config, { id: idFor("note", project, date, text), content, metadata: { kind: "decision", project } });
    say(`${tag} ${green("Noted.")} Ask later with: beenhere why "..."`);
    return 0;
  } catch (e) {
    reportError(e);
    return 1;
  }
}

async function why(args) {
  const question = args.join(" ").trim();
  if (!question) return usage(1);
  const config = loadConfig();
  try {
    const matches = await recall(config, question, { limit: 5 });
    if (!matches.length) {
      say(`${tag} Nothing remembered about that yet.`);
      return 0;
    }
    say(`${tag} ${bold("Here's what's remembered:")}`);
    showMatches(matches);
    return 0;
  } catch (e) {
    reportError(e);
    return 1;
  }
}

const INFORMATIVE = /because|instead|switch|migrat|replac|revert|remov|deprecat|upgrad|downgrad|workaround|fix|why|so that|in order to/i;

async function learn(args) {
  const config = loadConfig();
  const days = Number((args.find((a) => /^\d+$/.test(a)) ?? "90"));
  const project = projectName();
  const raw = git(["log", `--since=${days} days ago`, "--no-merges", "--date=short", "--pretty=format:%H%x1f%an%x1f%ad%x1f%s%x1f%b%x1e"]);
  if (!raw) {
    say(`${tag} No git history found here (or no commits in the last ${days} days).`);
    return 1;
  }
  const commits = raw
    .split("\x1e")
    .map((c) => c.trim().split("\x1f"))
    .filter((c) => c.length >= 4)
    .map(([hash, author, date, subject, body = ""]) => ({ hash, author, date, subject, body: body.trim() }))
    .filter((c) => INFORMATIVE.test(`${c.subject} ${c.body}`) || c.body.length > 40)
    .slice(0, 200);

  if (!commits.length) {
    say(`${tag} No commits with reasoning in them (words like "because", "instead", "switch", "fix").`);
    return 0;
  }
  say(`${tag} Learning ${commits.length} commits that explain a change...`);
  let saved = 0;
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < commits.length) {
        const c = commits[next++];
        const content = redact(`Commit in ${project} on ${c.date} by ${c.author}: ${c.subject}${c.body ? `\n${c.body.slice(0, 1500)}` : ""}`);
        try {
          await remember(config, { id: idFor("commit", project, c.hash), content, metadata: { kind: "commit", project } });
          saved++;
        } catch (e) {
          if (saved === 0 && next === 1) reportError(e);
        }
      }
    }),
  );
  say(`${tag} ${green(`Learned ${saved} commits.`)} Try: beenhere why "why did we ..."`);
  return saved ? 0 : 1;
}

const KEYS_URL = "https://console.supermemory.ai";

async function setup() {
  const current = loadConfig();
  if (!process.stdin.isTTY) {
    say(`${tag} Setup is interactive. In scripts or CI, set SUPERMEMORY_API_KEY and BEENHERE_NAMESPACE instead.`);
    return 1;
  }
  say(
    `${tag} ${bold("Connect Supermemory")} ${dim("(optional, free tier)")}`,
    "",
    "  beenhere already works on this machine. Connecting adds:",
    "  - smarter matching: similar errors, not just identical ones",
    "  - one memory across your machines, shareable with your team",
    "",
  );

  await ask(`  Press Enter to open ${KEYS_URL} and create a free API key...`);
  if (!openInBrowser(KEYS_URL)) say(`  Open this in your browser: ${KEYS_URL}`);
  say(dim("  Sign in, create an API key, copy it, then come back here."), "");

  const suggestion = suggestedNamespace(current.namespace);
  say(dim("  Everyone using the same memory name (in the same Supermemory organization) shares one memory."));
  const ns = cleanNamespace((await ask(`  Memory name (Enter for "${suggestion}"): `)) || suggestion);

  let key = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    const entered = await askHidden(`  Paste your API key${current.apiKey ? " (Enter to keep the current one)" : ""}: `);
    key = entered || current.apiKey;
    if (!key) {
      say(`${tag} No key entered. Run beenhere setup again anytime.`);
      return 1;
    }
    process.stderr.write(dim("  Checking the key... "));
    try {
      // Check against the memory you'll actually use, so keys scoped to it work too.
      await recall({ ...current, apiKey: key, namespace: ns }, "connection check", { limit: 1 });
      say(green("works."));
      break;
    } catch (e) {
      const status = e instanceof MemoryError ? e.status : 0;
      if (status && status !== 401 && status !== 403) {
        // Supermemory answered and accepted the key; it just had nothing for this check (e.g. a new memory).
        say(green("works."));
        break;
      }
      say(red(status ? "that key was rejected." : "couldn't reach Supermemory. Check your connection."));
      if (attempt === 3) return 1;
      key = "";
    }
  }

  const file = saveConfig({ apiKey: key, namespace: ns });
  say(`${tag} ${green("Connected")} to memory "${ns}". Settings saved to ${dim(file)} (readable only by you).`);

  const local = localCount(ns) || localCount(current.namespace);
  if (local) {
    const answer = (await ask(`  Copy the ${local === 1 ? "1 memory" : `${local} memories`} saved on this machine to Supermemory now? (Y/n) `)).toLowerCase();
    if (answer !== "n" && answer !== "no") {
      if (localCount(current.namespace) && current.namespace !== ns) saveConfig({ localSource: current.namespace });
      return upload();
    }
  }
  return 0;
}

function status() {
  const config = loadConfig();
  const pending = Object.values(loadPending()).filter((p) => p.cwd === process.cwd());
  const where =
    backend(config) === "local"
      ? `on this machine, ${localCount(config.namespace)} saved ${dim(`(${localFile(config.namespace)})`)}`
      : `Supermemory, memory "${bold(config.namespace)}"`;
  const lines = [
    `${tag} memory: ${where}`,
    backend(config) === "local" ? dim("  Want smarter matching and a team memory? beenhere setup") : "",
    `  Unfixed failures in this folder: ${pending.length}`,
    ...pending.map((p) => `    ${dim(p.command)}`),
  ];
  say(...lines.filter(Boolean));
  return 0;
}

async function upload() {
  const config = loadConfig();
  if (!config.apiKey) {
    say(`${tag} Connect Supermemory first: beenhere setup`);
    return 1;
  }
  const entries = [...localEntries(config.namespace), ...(config.localSource ? localEntries(config.localSource) : [])];
  if (!entries.length) {
    say(`${tag} Nothing saved on this machine yet.`);
    return 0;
  }
  let done = 0;
  for (const entry of entries) {
    try {
      await rememberCloud(config, { id: entry.id, content: entry.content, metadata: entry.metadata });
      done++;
    } catch (e) {
      reportError(e);
      break;
    }
  }
  const noun = entries.length === 1 ? "memory" : "memories";
  say(`${tag} ${green(`Copied ${done} of ${entries.length} ${noun}`)} to Supermemory "${config.namespace}". The local copy stays as a backup.`);
  return done === entries.length ? 0 : 1;
}

function usage(code = 0) {
  say(
    `${tag} ${bold("Your terminal remembers what fixed it.")}`,
    "",
    "  beenhere run <command>     Run a command. If it fails, see past fixes for similar errors.",
    "                             When it passes again, say what fixed it.",
    '  beenhere fix "<text>"      Save what fixed the latest failure in this folder.',
    '  beenhere note "<text>"     Remember a decision and why.',
    '  beenhere why "<question>"  Search fixes, decisions, and learned commits.',
    "  beenhere learn [days]      Learn from recent commit messages that explain a change.",
    "  beenhere setup             Optional: connect Supermemory for smarter matching and a team memory.",
    "  beenhere upload            Copy memories saved on this machine to Supermemory.",
    "  beenhere status            Show settings and unfixed failures here.",
    "",
    dim("  Errors are redacted (keys, tokens, passwords, your home path) before anything is saved."),
  );
  return code;
}

export async function main(argv) {
  const [cmd, ...rest] = argv;
  const args = rest[0] === "--" ? rest.slice(1) : rest;
  switch (cmd) {
    case "run":
      return run(args);
    case "fix":
      return fix(args);
    case "note":
      return note(args);
    case "why":
    case "search":
      return why(args);
    case "learn":
      return learn(args);
    case "setup":
      return setup();
    case "status":
      return status();
    case "upload":
      return upload();
    case undefined:
    case "help":
    case "-h":
    case "--help":
      return usage(0);
    case "-v":
    case "--version":
      say("beenhere 0.1.0");
      return 0;
    default:
      say(`${tag} Unknown command "${cmd}".`);
      return usage(1);
  }
}
