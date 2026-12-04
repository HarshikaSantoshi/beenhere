# beenhere

**Your terminal remembers what fixed it.**

Run your commands through `beenhere`. When one fails with an error you (or a teammate) have fixed before, it shows what fixed it, right there in the terminal. When a new error gets fixed, it asks what worked and remembers it. It also remembers *why* your team made decisions, so `beenhere why "why Upstash?"` has an answer six months from now.

Built on [Supermemory](https://supermemory.ai). Works without an account: memories stay on your machine unless you choose to connect Supermemory.

![beenhere showing a past fix for the same error in another project](https://raw.githubusercontent.com/HarshikaSantoshi/beenhere/main/demo.gif)

```
$ beenhere run npm run typecheck
src/time.ts(1,13): error TS2304: Cannot find name 'nxt'.

beenhere This error is at src/time.ts:1:13
beenhere You've been here before. Closest past fixes:
  1. Fix: Removed a stray console.log of an undefined variable
     Error in tab-bankruptcy while running `npm run build`, at lib/pool.ts:2:13
     lib/pool.ts(2,13): error TS2304: Cannot find name 'nxt'.
```

## Why

I kept hitting the same handful of errors across projects: the same Lambda import error, the same Docker build flag, the same TypeScript mistake. Every time, I'd half-remember fixing it, then spend twenty minutes finding the fix again. The fix lived in my head, an old chat, or a Slack thread nobody could find. I wanted my terminal to remember for me, and for my team.

## Try it in 10 seconds

No account, no setup:

```bash
npx beenhere run npm test
```

Or install it: `npm install -g beenhere`. Needs Node 18 or newer. Works on macOS, Linux, and Windows.

Out of the box, memories are saved in a file on your machine and matched by the words in the error. That catches most repeats, since the same error usually comes back with nearly the same text.

## Upgrade: Supermemory (optional, free tier)

1. Run `beenhere setup`. It opens console.supermemory.ai in your browser.
2. Sign up (free), create an API key, and copy it.
3. Paste it back in the terminal (it's hidden as you paste). beenhere checks it right away.
4. Pick a memory name. Teammates who use the same name share one memory.
5. Say yes to copying what you've saved locally so far.

In CI or scripts, set `SUPERMEMORY_API_KEY` and `BEENHERE_NAMESPACE` instead.

| | On your machine | With Supermemory |
|---|---|---|
| Setup | None | A free API key |
| Finds | The same error, even reworded a little | Related errors with different wording, by meaning |
| Shared | This machine only | Every machine you use, and your team |

## Use

| Command | What it does |
|---|---|
| `beenhere run <command>` | Runs the command as usual. If it fails, shows where the error is (`file:line:col`, clickable in VS Code's terminal) and the closest past fixes. When it passes again, asks what fixed it. |
| `beenhere fix "<text>"` | Saves what fixed the latest failure in this folder (for when you fixed it without rerunning through beenhere). |
| `beenhere note "<text>"` | Remembers a decision and why, with the branch and last commit as context. |
| `beenhere why "<question>"` | Searches everything remembered: fixes, decisions, and learned commits. |
| `beenhere learn [days]` | Learns from recent commit messages that explain a change ("because", "instead", "switch", "fix", and so on). Defaults to 90 days. |
| `beenhere status` | Shows where memories are saved and any unfixed failures in this folder. |
| `beenhere setup` | Optional: connect Supermemory for meaning-based matching and a team memory. |
| `beenhere upload` | Copies memories saved on this machine to Supermemory. |

**Tip: put it in your npm scripts** so everyone gets it without thinking about it.

First add it to the project, so everyone who runs `npm install` gets it:

```bash
npm install --save-dev beenhere
```

Then use it in your scripts:

```json
"scripts": {
  "test": "beenhere run jest",
  "build": "beenhere run tsc"
}
```

Now a plain `npm test` remembers fixes.

## For teams

With Supermemory connected, everyone who uses the same memory name in the same Supermemory organization shares one memory. One person fixes the weird Docker error once, and the next person who hits it sees the fix. Set it per project with an environment variable:

```bash
export BEENHERE_NAMESPACE=acme-backend
```
On Windows (Command Prompt): `set BEENHERE_NAMESPACE=acme-backend`


## What leaves your machine

- **Nothing at all, by default.** Without Supermemory, memories stay in `~/.beenhere/` on your machine.
- **With Supermemory: only what you'd expect.** The error lines from failed commands, the fixes you type, notes you save with `beenhere note`, and commit messages if you run `beenhere learn`. Successful runs send nothing, and command output is never streamed anywhere.
- **Redacted first.** Before anything is saved or searched, beenhere strips API keys and tokens (GitHub, OpenAI-style, Stripe, Slack, Google, npm, AWS), bearer tokens, JWTs, private keys, passwords in URLs, `*_SECRET=` / `*_TOKEN=` style assignments, and replaces your home folder path with `~`.
- **Just the error lines.** It keeps only the lines that look like errors (falling back to the last few lines if none do), and skips build progress messages. When matching, timestamps, memory addresses, and line numbers are ignored, so the same mistake on a different line still matches. What's saved and shown keeps the real line numbers.
- **Your key stays local.** The API key, local memories, and pending failures live in `~/.beenhere/`, readable only by you.

## How it works

```mermaid
flowchart LR
  A[beenhere run cmd] --> B{exit code}
  B -- fails --> C[Extract + redact error lines]
  C --> D[Search your memory: local file or Supermemory]
  D --> E[Show closest past fixes]
  C --> F[Remember as pending on this machine]
  B -- passes, was failing --> G[Ask: what fixed it?]
  G --> H[Save error + fix]
```

- **Local memory** is a JSON Lines file matched with TF-IDF similarity on the error lines only (not the command or folder, which would make unrelated errors look alike).
- **Supermemory** is used through its v5 API: one namespace per memory, hybrid search over fixes, decisions, and commits.
- Zero dependencies: plain Node.js, so `npx beenhere` starts in seconds.
- beenhere's own messages go to stderr, so piping a command's output still works.

## How it compares

There are good tools in this space with a different focus. [deja-vu](https://github.com/vshulcz/deja-vu) searches your past AI agent sessions (Claude Code, Codex, opencode) locally, and [dejafix](https://github.com/bigfree/dejafix) gives AI coding agents a local memory of fixes that already failed. beenhere is for the commands **you** run, catches the failure at the moment it happens without an agent in the loop, and is built to be shared across a team.

## What I'd change

- Learn from CI failures automatically, not just local runs.
- Suggest a fix from similar errors other people have hit, not only your own memory.
- Better local matching, maybe with a small on-device embedding model, so the free mode finds reworded errors as well as Supermemory does.

## License

MIT

Made by [Harshika Santoshi](https://github.com/HarshikaSantoshi)
