import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { arr, tokens } from "./util.mjs";

const RESEARCH_DIRS = ["research", "docs/research"];

function jsonFiles(root, dir) {
  const full = path.join(root, dir);
  if (!existsSync(full)) return [];
  return readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return jsonFiles(root, rel);
    return entry.name.endsWith(".json") ? [rel] : [];
  });
}

function readSeeds(root, rel) {
  try {
    return arr(JSON.parse(readFileSync(path.join(root, rel), "utf8")).seeds).filter((s) => typeof s === "string");
  } catch {
    return [];
  }
}

export function seedMatches(seed, keywordTokenSets) {
  const wanted = tokens(seed);
  return wanted.length > 0 && keywordTokenSets.some((set) => wanted.every((t) => set.has(t)));
}

export function checkStrayResearch(ctx, inventory) {
  const topics = arr(inventory?.topics);
  if (topics.length === 0) return;
  const keywordTokenSets = topics.map((t) => new Set(tokens(t.keyword)));
  for (const rel of RESEARCH_DIRS.flatMap((dir) => jsonFiles(ctx.root, dir))) {
    const seeds = readSeeds(ctx.root, rel);
    if (seeds.length === 0 || seeds.some((seed) => seedMatches(seed, keywordTokenSets))) continue;
    ctx.fail("research", rel, `None of its seeds (${seeds.slice(0, 3).join(", ")}) is a keyword in docs/research/inventory.json. It looks like another site's research. Remove it, or add its topics to the inventory if they belong here.`);
  }
}
