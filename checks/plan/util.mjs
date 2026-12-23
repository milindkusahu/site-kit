import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const HELD_FILE = "src/lib/seo/held.json";
export const RELEASES_FILE = "docs/releases.json";

// Adoption is an import of held.json (or of the kit's seo/held) or a call of applyHeld in a code file, comments left out: a Markdown file,
// a comment or a string that only mentions held.json is not adoption, and a wrapper outside src/ is.
const CODE = /\.(m?[jt]sx?|cjs|cts|astro)$/;
const SKIP = new Set(["node_modules", ".git", "dist", "dist-held", "target", "coverage", "test-results", ".next", ".astro", ".wrangler", "docs", "research", "public"]);
const USES = [/\b(?:import|export)\s[^;]*?from\s*["'][^"']*(?:held\.json|seo\/held)["']/, /\bimport\s*\(\s*["'][^"']*(?:held\.json|seo\/held)["']/, /\brequire\s*\(\s*["'][^"']*held\.json["']/, /\bapplyHeld\s*\(/];

const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

// A folder the process may not read (EPERM) holds no code it could be using.
function entries(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function sourceUsesHeld(root) {
  const walk = (dir) => entries(path.join(root, dir)).flatMap((e) => (e.isDirectory() ? (SKIP.has(e.name) ? [] : walk(path.join(dir, e.name))) : [path.join(dir, e.name)]));
  const uses = (rel) => {
    try {
      return statSync(path.join(root, rel)).size < 1_000_000 && USES.some((re) => re.test(withoutComments(readFileSync(path.join(root, rel), "utf8"))));
    } catch {
      return false; // a link to nowhere, a folder named like a script, a file that can't be read
    }
  };
  return walk(".").some((rel) => CODE.test(rel) && rel !== HELD_FILE && uses(rel));
}

/**
 * A site has adopted held pages when it has src/lib/seo/held.json, or docs/releases.json (which exists only for held pages),
 * or its source imports held.json or uses applyHeld: then a missing held.json is an error, never "not adopted". A docs/silo.json
 * alone is not adoption. Until a site has adopted, every check behaves as it did before 3.5.0.
 */
export const isAdopted = (root) => existsSync(path.join(root, HELD_FILE)) || existsSync(path.join(root, RELEASES_FILE)) || sourceUsesHeld(root);

/** Held pages can't be adopted on a Next.js site yet: dynamicParams = false fails with cacheComponents, and notFound() answers 200 on a held address's first request. */
export function isNextSite(root) {
  const file = path.join(root, "package.json");
  if (!existsSync(file)) return false;
  try {
    const pkg = JSON.parse(readFileSync(file, "utf8"));
    return Boolean({ ...pkg.dependencies, ...pkg.devDependencies }["next"]);
  } catch {
    return false;
  }
}

/**
 * One key per address, for every comparison of paths in the held-pages code: no query or hash, percent-decoded,
 * one leading slash, no trailing slash. "/old-live", "/old-live/" and "/%C3%BC" and "/ü/" are each one address.
 */
export function addressKey(value) {
  let text = String(value).split(/[?#]/)[0] ?? "";
  try {
    text = decodeURI(text);
  } catch { /* keep it as written */ }
  text = `/${text.replace(/^\/+/, "")}`.replace(/\/{2,}/g, "/");
  return text.length > 1 ? text.replace(/\/+$/, "") : text;
}

export function createContext(root) {
  const problems = [];
  let adopted;
  return {
    root,
    // Looked up when first asked: it reads the project's code, which a check that never asks shouldn't pay for.
    get adopted() {
      adopted ??= isAdopted(root);
      return adopted;
    },
    set adopted(value) {
      adopted = value;
    },
    problems,
    fail: (stage, file, message) => problems.push({ stage, file, message }),
    file: (rel) => path.join(root, rel),
    exists: (rel) => existsSync(path.join(root, rel)),
    json(rel) {
      const full = path.join(root, rel);
      if (!existsSync(full)) return null;
      try {
        return JSON.parse(readFileSync(full, "utf8"));
      } catch (error) {
        problems.push({ stage: "format", file: rel, message: `Not valid JSON: ${String(error)}` });
        return null;
      }
    },
  };
}

export const words = (s) => (typeof s === "string" ? s.trim().split(/\s+/).filter(Boolean).length : 0);
export const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
export const isUrl = (s) => typeof s === "string" && /^https?:\/\/\S+$/.test(s);
export const arr = (v) => (Array.isArray(v) ? v : []);

export function median(values) {
  const sorted = values.filter((v) => typeof v === "number" && v > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function tokens(text) {
  return String(text ?? "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
}

export function tickedStages(ctx) {
  const rel = "docs/PROGRESS.md";
  if (!ctx.exists(rel)) return new Set();
  const text = readFileSync(ctx.file(rel), "utf8");
  return new Set([...text.matchAll(/^\s*-\s*\[[xX]\]\s*Kickoff:\s*([^(\n]+)/gm)].map((m) => m[1].trim().toLowerCase()));
}
