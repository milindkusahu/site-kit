// Is HEAD what gets deployed? The `live` tag names a commit, and the weekly publisher builds from it next week.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

// A remote that never answers (ls-remote, fetch, push) must not hold a deploy for ever: git gets 30 seconds, and a prompt for a password counts as no answer.
export const GIT_MS = 30_000;

export const git = (root, ...args) => {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true, timeout: Number(process.env.SITE_KIT_GIT_MS) || GIT_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  return { ok: r.status === 0, out: String(r.stdout ?? "").trimEnd(), err: String(r.stderr ?? r.error?.message ?? "").trim() };
};

export const isPushed = (root, commit) => git(root, "branch", "-r", "--contains", commit).out !== "";

/** Has a deploy of this site been recorded? The `live` tag on origin says so, whatever this folder has fetched. Unknown (no network, no remote) counts as no. */
export const isRecordedLive = (root) => /\srefs\/tags\/live$/m.test(git(root, "ls-remote", "--tags", "origin", "refs/tags/live").out);

/** When HEAD left `commit`, from HEAD's reflog: { at (ms), to (the commit it moved to) }, or null while HEAD is still on it (or was never seen on it). */
export function headLeft(root, commit) {
  const moves = git(root, "log", "-g", "--format=%H %gd", "--date=unix", "HEAD").out.split("\n")
    .map((line) => /^([0-9a-f]+) HEAD@\{(\d+)\}$/.exec(line)).filter(Boolean)
    .map((m) => ({ to: m[1], at: Number(m[2]) * 1000 }));
  const last = moves.findIndex((move) => move.to === commit);
  return last > 0 ? moves[last - 1] : null;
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
