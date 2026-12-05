import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// GitHub Free caps private repos at 2,000 Actions minutes and 500 MB of artifact storage a month,
// shared by every repo of the account, and the $0 budget blocks jobs once either runs out. On
// 2026-12-05 every site's CI was failing: each run uploaded its Playwright report for 90 days
// (8.5 GB stored), and browser tests ran on every push. These rules keep a workflow inside the cap.

export const MAX_RETENTION_DAYS = 7;

const lines = (text) => text.split("\n").map((raw, i) => ({ raw, n: i + 1, indent: raw.search(/\S/), body: raw.trim() }));

/** True when the workflow runs on `push`, in any of the three `on:` spellings. */
export function triggersOnPush(text) {
  const inline = text.match(/^on:[ \t]*(\S.*)$/m);
  if (inline) return /\bpush\b/.test(inline[1] ?? "");
  const block = text.match(/^on:[ \t]*\n((?:[ \t]+.*\n?|[ \t]*\n)*)/m);
  return Boolean(block && /^[ \t]+push\s*:/m.test(block[1] ?? ""));
}

function pushHasPathsIgnore(text) {
  const block = text.match(/^[ \t]+push[ \t]*:[ \t]*\n((?:[ \t]{4,}.*\n?)*)/m);
  return Boolean(block && /paths-ignore\s*:/.test(block[1] ?? ""));
}

function pushProblems(text) {
  const problems = [];
  if (!pushHasPathsIgnore(text)) problems.push({ line: 1, message: "runs on push without paths-ignore: a docs-only push spends minutes (add paths-ignore: [\"docs/**\", \"**/*.md\"])" });
  for (const l of lines(text)) {
    if (/playwright install|install-deps/.test(l.body)) problems.push({ line: l.n, message: "installs browsers in a workflow that runs on push: move browser tests to a pull_request or workflow_dispatch workflow" });
    if (/^matrix\s*:/.test(l.body)) problems.push({ line: l.n, message: "a matrix in a workflow that runs on push multiplies minutes: move it to pull_request, schedule or workflow_dispatch" });
  }
  return problems;
}

/** The lines of the step that starts at `start` (a `- ` item), up to the next item at its indent. */
function stepLines(all, start) {
  const head = all[start];
  const end = all.findIndex((l, i) => i > start && l.body !== "" && l.indent <= (head?.indent ?? 0));
  return all.slice(start, end === -1 ? undefined : end);
}

function stepStart(all, usesIndex) {
  for (let i = usesIndex; i >= 0; i--) if (all[i]?.body.startsWith("- ")) return i;
  return usesIndex;
}

function uploadProblems(step, line) {
  // A step's first key may share the dash line (`- if: failure()`), so read it without the dash.
  const text = step.map((l) => l.body.replace(/^- /, "")).join("\n");
  const problems = [];
  const days = Number(text.match(/retention-days:\s*(\d+)/)?.[1]);
  if (!(days >= 1 && days <= MAX_RETENTION_DAYS)) problems.push({ line, message: `artifact upload without retention-days of 1 to ${MAX_RETENTION_DAYS}: the default keeps it 90 days and fills the 500 MB storage cap` });
  if (!/^if:\s*\$?\{?\{?\s*failure\(\)/m.test(text)) problems.push({ line, message: "artifact upload must run only on failure (if: failure()): a passing run's report is never read" });
  return problems;
}

/** Every budget problem in one workflow file's text. */
export function workflowProblems(text) {
  const all = lines(text);
  const problems = triggersOnPush(text) ? pushProblems(text) : [];
  all.forEach((l, i) => {
    if (/uses:\s*actions\/upload-artifact@/.test(l.body)) problems.push(...uploadProblems(stepLines(all, stepStart(all, i)), l.n));
  });
  return problems;
}

/**
 * Dependabot rebases its open PRs whenever main changes, and each rebase reruns every PR workflow.
 * On 2026-12-05 that spent about 700 minutes in one day on one repo. Every update entry needs
 * `rebase-strategy: disabled`.
 */
export function dependabotProblems(text) {
  const all = lines(text);
  const starts = all.map((l, i) => (l.body.startsWith("- package-ecosystem:") ? i : -1)).filter((i) => i >= 0);
  return starts
    .filter((start) => !stepLines(all, start).some((l) => /^rebase-strategy:\s*["']?disabled/.test(l.body)))
    .map((start) => ({ line: start + 1, message: "Dependabot entry without rebase-strategy: disabled: it rebases its PRs on every push to main and each rebase reruns CI" }));
}

const readIf = (file) => (existsSync(file) ? readFileSync(file, "utf8") : null);

/** Problems in every workflow under <root>/.github/workflows, and in <root>/.github/dependabot.yml. */
export function scanWorkflows(root) {
  const dir = path.join(root, ".github", "workflows");
  const workflows = existsSync(dir) ? readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)) : [];
  const found = workflows.flatMap((f) => workflowProblems(readFileSync(path.join(dir, f), "utf8")).map((p) => ({ file: `.github/workflows/${f}`, ...p })));
  const dependabot = readIf(path.join(root, ".github", "dependabot.yml"));
  return dependabot === null ? found : [...found, ...dependabotProblems(dependabot).map((p) => ({ file: ".github/dependabot.yml", ...p }))];
}
