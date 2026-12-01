// Keeps the agent instruction files small and true.
// Fails when AGENTS.md outgrows its limit (some tools stop reading at 32 KB,
// and every line is read on every task), when a per-folder AGENTS.md stops
// being a short pointer, or when a file path named in AGENTS.md or
// docs/agents/*.md no longer exists.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const MAX_ROOT_BYTES = 24 * 1024;
const MAX_ROOT_LINES = 220;
const MAX_NESTED_BYTES = 2 * 1024;
const SKIP = new Set(["node_modules", "assets", ".git", ".claude", ".vercel", "stocks", "learn", "images", "seo-reports", "android"]);
const problems = [];

const files = [];
(function walk(dir, depth) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (!SKIP.has(name) && depth < 4) walk(p, depth + 1);
    } else if (name === "AGENTS.md") files.push(p);
  }
})(root, 0);
const docsDir = join(root, "docs", "agents");
if (existsSync(docsDir)) for (const n of readdirSync(docsDir)) if (n.endsWith(".md")) files.push(join(docsDir, n));

const top = new Set(readdirSync(root));
for (const file of files) {
  const rel = relative(root, file).replace(/\\/g, "/");
  const text = readFileSync(file, "utf8");
  const bytes = Buffer.byteLength(text);
  if (rel === "AGENTS.md") {
    const lines = text.split("\n").length;
    if (bytes > MAX_ROOT_BYTES) problems.push(`AGENTS.md is ${bytes} bytes (limit ${MAX_ROOT_BYTES}). Move feature knowledge to docs/agents/.`);
    if (lines > MAX_ROOT_LINES) problems.push(`AGENTS.md is ${lines} lines (limit ${MAX_ROOT_LINES}). Move feature knowledge to docs/agents/.`);
  } else if (rel.endsWith("/AGENTS.md") && bytes > MAX_NESTED_BYTES) {
    problems.push(`${rel} is ${bytes} bytes (limit ${MAX_NESTED_BYTES}). A folder AGENTS.md is a short pointer to docs/agents/.`);
  }
  // File paths in backticks: only tokens that start with a real top-level
  // folder of this repo, so routes, SQL names and globs are left alone.
  for (const m of text.matchAll(/`([^`\s]+)`/g)) {
    let t = m[1].split("::")[0].replace(/[.,;)]+$/, "");
    if (!t.includes("/") || /[*<>{}$()=:?|\\]/.test(t) || t.startsWith("/") || t.startsWith("http")) continue;
    if (!top.has(t.split("/")[0])) continue;
    if (!existsSync(join(root, t))) problems.push(`${rel}: \`${m[1]}\` does not exist`);
  }
}

if (problems.length) {
  console.error("check-agents-md: " + problems.length + " problem(s)");
  for (const p of [...new Set(problems)]) console.error("  - " + p);
  process.exit(1);
}
console.log(`check-agents-md: ok (${files.length} files, AGENTS.md ${Buffer.byteLength(readFileSync(join(root, "AGENTS.md"), "utf8"))} bytes)`);
