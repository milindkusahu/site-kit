// Is HEAD what gets deployed? The `live` tag names a commit, and the weekly publisher builds from it next week.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

// A remote that never answers (ls-remote, fetch, push) must not hold a deploy for ever: git gets 30 seconds, and a prompt for a password counts as no answer.
export const GIT_MS = 30_000;

export const git = (root, ...args) => {
  const timeout = Number(process.env.SITE_KIT_GIT_MS) || GIT_MS;
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true, timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  const err = r.error?.code === "ETIMEDOUT" ? `no answer in ${timeout / 1000} s` : String(r.stderr || r.error?.message || "").trim();
  return { ok: r.status === 0, out: String(r.stdout ?? "").trimEnd(), err };
};

export const isPushed = (root, commit) => git(root, "branch", "-r", "--contains", commit).out !== "";

/**
 * Has a deploy of this site been recorded? { recorded, unasked }. The `live` tag says so, on origin or in this folder (written here
 * when its push failed). unasked: why origin couldn't be asked, which is not "never deployed". A folder with no origin has only its own tag.
 */
export function recordedLive(root) {
  const here = git(root, "rev-parse", "--verify", "--quiet", "refs/tags/live").ok;
  if (!git(root, "remote", "get-url", "origin").ok) return { recorded: here, unasked: null };
  const asked = git(root, "ls-remote", "--tags", "origin", "refs/tags/live");
  return { recorded: here || /\srefs\/tags\/live$/m.test(asked.out), unasked: asked.ok ? null : asked.err.split("\n").filter(Boolean).join("; ").slice(0, 300) };
}

/**
 * Where HEAD was at `when` (ms), from the moves its reflog has since the check passed on `commit` at `checkedAt` (ms): { to, at }
 * when it was on another commit then, else null. Being back on the commit now doesn't count: the upload may have come from the other one.
 */
export function headElsewhere(root, { commit, checkedAt, when }) {
  const then = git(root, "log", "-g", "--format=%H %gd", "--date=unix", "HEAD").out.split("\n")
    .map((line) => /^([0-9a-f]+) HEAD@\{(\d+)\}$/.exec(line)).filter(Boolean)
    .map((m) => ({ to: m[1], at: Number(m[2]) * 1000 }))
    // The reflog keeps whole seconds, newest first.
    .find((move) => move.at >= Math.floor(checkedAt / 1000) * 1000 && move.at <= when);
  return then && then.to !== commit ? then : null;
}

/**
 * The files that differ from `commit` (committed since or not, untracked ones too) and were last written before `when` (ms).
 * The folder was clean when the check passed, so each was changed after it. A deleted file has no time to read and is left out.
 */
export function changedBefore(root, commit, when) {
  const names = [git(root, "diff", "--name-only", "-z", commit), git(root, "ls-files", "--others", "--exclude-standard", "-z")].flatMap((r) => r.out.split("\0")).filter(Boolean);
  return [...new Set(names)].filter((name) => statSync(path.join(root, name), { throwIfNoEntry: false })?.mtimeMs < when).sort();
}

/** Why HEAD isn't what this folder would deploy: [] or one line per reason. */
export function headProblems(root) {
  if (!git(root, "rev-parse", "--is-inside-work-tree").ok) return ["This folder isn't a git repository, so the deploy can't be recorded (the `live` tag names the commit that is live)."];
  const status = git(root, "status", "--porcelain");
  if (!status.ok) return [`git status failed: ${status.err}`];
  const changed = status.out.split("\n").filter(Boolean);
  if (changed.length > 0) return [`The folder has ${changed.length} uncommitted change(s) (${changed.slice(0, 5).map((l) => l.slice(3)).join(", ")}${changed.length > 5 ? ", ..." : ""}), so the commit isn't what the build was made from.`];
  if (!isPushed(root, "HEAD")) return ["HEAD isn't pushed (no remote branch has this commit), so the other machine and the publisher can't build it."];
  return [];
}

// The note lives inside .git: never committed, never in the build, and each worktree has its own.
function checkedFile(root) {
  const rel = git(root, "rev-parse", "--git-path", "site-kit-deploy-check");
  return rel.ok ? path.resolve(root, rel.out) : null;
}

/** deploy-check passed for HEAD: deploy-record tags this commit, also when it runs later and HEAD has moved. */
export function noteChecked(root, now = new Date()) {
  const file = checkedFile(root);
  if (file) writeFileSync(file, `${JSON.stringify({ commit: git(root, "rev-parse", "HEAD").out, at: now.toISOString() })}\n`);
}

/** A refused check approves nothing: an older note must not let the next deploy-record through. */
export function forgetChecked(root) {
  const file = checkedFile(root);
  if (file) rmSync(file, { force: true });
}

/** The check's deploy is recorded: this note covers that one deploy, and no later one. */
export function markRecorded(root, version) {
  const file = checkedFile(root);
  const note = readChecked(root);
  if (file && note) writeFileSync(file, `${JSON.stringify({ ...note, recorded: version })}\n`);
}

/** { commit, at, recorded? } of the last check that passed here, or null. recorded: the Cloudflare version its deploy was recorded as. */
export function readChecked(root) {
  const file = checkedFile(root);
  if (!file || !existsSync(file)) return null;
  try {
    const note = JSON.parse(readFileSync(file, "utf8"));
    return /^[0-9a-f]{40,64}$/.test(note.commit) && Number.isFinite(Date.parse(note.at)) ? note : null;
  } catch {
    return null;
  }
}
