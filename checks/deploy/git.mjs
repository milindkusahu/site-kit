// Is HEAD what gets deployed? The `live` tag names a commit, and the weekly publisher builds from it next week.
import { spawnSync } from "node:child_process";

export const git = (root, ...args) => {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true });
  return { ok: r.status === 0, out: String(r.stdout ?? "").trimEnd(), err: String(r.stderr ?? r.error?.message ?? "").trim() };
};

/** Why HEAD isn't what this folder would deploy: [] or one line per reason. */
export function headProblems(root) {
  if (!git(root, "rev-parse", "--is-inside-work-tree").ok) return ["This folder isn't a git repository, so the deploy can't be recorded (the `live` tag names the commit that is live)."];
  const status = git(root, "status", "--porcelain");
  if (!status.ok) return [`git status failed: ${status.err}`];
  const changed = status.out.split("\n").filter(Boolean);
  if (changed.length > 0) return [`The folder has ${changed.length} uncommitted change(s) (${changed.slice(0, 5).map((l) => l.slice(3)).join(", ")}${changed.length > 5 ? ", ..." : ""}), so the commit isn't what the build was made from.`];
  if (git(root, "branch", "-r", "--contains", "HEAD").out === "") return ["HEAD isn't pushed (no remote branch has this commit), so the other machine and the publisher can't build it."];
  return [];
}
