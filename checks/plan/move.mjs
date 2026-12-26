// A site that replaces a live one copies its pages as they are. A design step (🎨) belongs to a new page or a new control, or to
// a new look Milind asked for in his own words (2026-12-23, gcamapk.io: "how many times i neeed to tell you this site is
// diffrent from what we build from scratch").
import { readFileSync } from "node:fs";
import { movedFrom } from "../parity/index.mjs";

const STEP = /^\s*[-*]\s+\[ \]\s+(Step\s+[^:]+):\s*(.*🎨.*)$/;
const IS_NEW = /\bnew (?:page|control)s?\b/i;

/** The part of docs/SPEC.md under "## Redesign asked for", or "". */
const asked = (spec) => /^##\s+Redesign asked for\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/im.exec(spec)?.[1] ?? "";

/** Is this step under his quoted words? A line that names the step and quotes three words or more. */
const quoted = (section, name) => section.split("\n").some((l) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(l) && /["“][^"”]*\S+\s+\S+\s+\S+[^"”]*["”]/.test(l));

export function checkMove(ctx) {
  if (!movedFrom(ctx.root) || !ctx.exists("docs/PROGRESS.md")) return;
  const steps = readFileSync(ctx.file("docs/PROGRESS.md"), "utf8").split(/^##\s+Open items/im)[0].split("\n").map((l) => STEP.exec(l)).filter(Boolean);
  const section = ctx.exists("docs/SPEC.md") ? asked(readFileSync(ctx.file("docs/SPEC.md"), "utf8")) : "";
  for (const [, name, text] of steps) {
    if (IS_NEW.test(text) || quoted(section, name)) continue;
    ctx.fail("move", "docs/PROGRESS.md", `${name} is a design step (🎨) on a site that is moved as it is. Take the 🎨 off, or say which "new page" or "new control" it draws, or quote Milind's words for a new look in docs/SPEC.md under "## Redesign asked for", with the step's name.`);
  }
}
