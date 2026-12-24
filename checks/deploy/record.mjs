// site-kit deploy-record: after a deploy that succeeded, the annotated git tag `live` names the commit that is live and its Cloudflare version.
// The weekly publisher builds from that tag and stops when Cloudflare serves another version than it names.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { git, isPushed, readChecked } from "./git.mjs";

const AGAIN = "The site is live and this deploy isn't recorded, so the weekly publisher will stop with \"a deploy by hand\".";
const RERUN = "Run `site-kit deploy-record` again by hand: it records the commit deploy-check passed, whatever was committed since.";
// The deploy starts seconds after the check; two clocks (this machine's and Cloudflare's) may differ a little.
const CLOCK_SLACK_MS = 2 * 60_000;
const TAG_VERSION = /^cloudflare-version:\s*(\S+)\s*$/m;

/** The tag's message, exactly as the publisher reads it (tagMessage and versionInTag in claude-workflow's publish-plan.mjs). */
export const tagMessage = ({ version, at, by = "deploy" }) => `live\n\ncloudflare-version: ${version}\nrecorded: ${at}\nby: ${by}\n`;

function wrangler(root) {
  const win = process.platform === "win32";
  const local = path.join(root, "node_modules", ".bin", win ? "wrangler.cmd" : "wrangler");
  const [command, args] = existsSync(local) ? [local, []] : ["bunx", ["wrangler"]];
  // shell: true on Windows joins the args unquoted, and the path can contain spaces.
  return spawnSync(win ? `"${command}"` : command, [...args, "deployments", "status", "--json"], { cwd: root, encoding: "utf8", timeout: 120_000, windowsHide: true, shell: win });
}

/** What Cloudflare serves: { version, createdOn }. Throws when it can't be asked, and on a gradual deployment (two versions live). */
export function cloudflareDeployment(root, run = wrangler) {
  const r = run(root);
  const out = String(r.stdout ?? "");
  if (r.status !== 0 || !out.includes("{")) throw new Error(`Cloudflare couldn't be asked which version is live (\`wrangler deployments status --json\`; is wrangler signed in?): ${String(r.stderr || r.error?.message || out).trim().split("\n").slice(-3).join(" ")}`);
  const status = JSON.parse(out.slice(out.indexOf("{")));
  const versions = status.versions ?? [];
  if (versions.length !== 1) throw new Error(`Cloudflare serves ${versions.length} versions at once (a gradual deployment), so no single version can be recorded. Finish it first (one version at 100%).`);
  return { version: versions[0].version_id, createdOn: status.created_on };
}

// The publisher's checkout is a detached HEAD with docs/ from main, and it writes the tag itself after its own checks. A failure here must not look like a failed deploy.
function forPublisher(root, deployment) {
  try {
    return `Deploy record: Cloudflare serves version ${deployment(root).version}. SITE_KIT_PUBLISHER is set, so the live tag is left to the publisher.`;
  } catch (error) {
    return `Deploy record: SITE_KIT_PUBLISHER is set, so the live tag is left to the publisher (${error instanceof Error ? error.message : String(error)}).`;
  }
}

// git's own reason (its "fatal:", "error:" or "ssh:" line), not whatever it printed last.
const reason = (err) => (err.split("\n").find((l) => /^(fatal|error|ssh):/i.test(l.trim())) ?? err.split("\n").at(-1) ?? "").trim().replace(/\.$/, "");

function must(result, what) {
  if (!result.ok) throw new Error(`${what} failed (${reason(result.err)}). ${AGAIN} ${RERUN}`);
}

/** The commit deploy-check passed in this folder: what the deploy that followed put live. Throws when there is none to record. */
function checkedCommit(root) {
  if (!git(root, "rev-parse", "--is-inside-work-tree").ok) throw new Error(`This folder isn't a git repository, so the deploy can't be recorded (the \`live\` tag names the commit that is live). ${AGAIN}`);
  const checked = readChecked(root);
  if (!checked) throw new Error(`\`site-kit deploy-check\` hasn't passed in this folder, so which commit is live isn't known (it notes the commit it approved; a folder with uncommitted changes or an unpushed commit never passes). ${AGAIN} Commit, push, and deploy again through the site's deploy script.`);
  if (!isPushed(root, checked.commit)) throw new Error(`The commit deploy-check passed (${checked.commit.slice(0, 7)}) is on no remote branch any more, so the publisher couldn't build it. ${AGAIN} Push it, or deploy again.`);
  return checked;
}

function staleProblem(root, checked, live) {
  const deployedAt = Date.parse(live.createdOn ?? "");
  if (Number.isFinite(deployedAt) && deployedAt + CLOCK_SLACK_MS < Date.parse(checked.at)) return `Cloudflare's live deployment is from ${live.createdOn}, before deploy-check passed here (${checked.at}): the deploy after the check failed or never ran, so there is nothing new to record. Deploy again.`;
  const tagged = git(root, "tag", "-l", "--format=%(contents)", "live").out;
  const taggedCommit = git(root, "rev-parse", "--verify", "--quiet", "live^{commit}").out;
  if (TAG_VERSION.exec(tagged)?.[1] === live.version && taggedCommit && taggedCommit !== checked.commit) return `The live tag already names Cloudflare version ${live.version}, on commit ${taggedCommit.slice(0, 7)}, and deploy-check last passed ${checked.commit.slice(0, 7)}: no deploy has happened since that tag was written. Nothing is recorded again.`;
  return null;
}

/** Writes and pushes the `live` tag. Returns the line to print; throws, with what to do, when the deploy can't be recorded. */
export function recordDeploy(root, { env = process.env, deployment = cloudflareDeployment, now = new Date() } = {}) {
  if (env.SITE_KIT_PUBLISHER === "1") return forPublisher(root, deployment);
  const checked = checkedCommit(root);
  let live;
  try {
    live = deployment(root);
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)} ${AGAIN} Once that is fixed: ${RERUN}`, { cause: error });
  }
  const stale = staleProblem(root, checked, live);
  if (stale) throw new Error(stale);
  must(git(root, "tag", "--force", "-a", "live", checked.commit, "-m", tagMessage({ version: live.version, at: now.toISOString() })), "git tag");
  must(git(root, "push", "--force", "origin", "refs/tags/live"), "The push of the live tag (it is written here, not on GitHub)");
  const moved = git(root, "rev-parse", "HEAD").out === checked.commit ? "" : " HEAD has moved since: the tag is on the commit that was deployed.";
  return `Deploy record: tag live is on ${checked.commit.slice(0, 7)} with Cloudflare version ${live.version}, and pushed.${moved}`;
}
