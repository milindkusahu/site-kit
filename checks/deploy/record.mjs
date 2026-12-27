// site-kit deploy-record: after a deploy that succeeded, the annotated git tag `live` names the commit that is live and its Cloudflare version.
// The weekly publisher builds from that tag and stops when Cloudflare serves another version than it names.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { changedBefore, git, headElsewhere, isPushed, markRecorded, readChecked } from "./git.mjs";

const AGAIN = "If a deploy just went live, it isn't recorded, so the weekly publisher will stop with \"a deploy by hand\".";
const RERUN = "Run `bunx site-kit deploy-record` again by hand, in this folder on this machine: it records the commit deploy-check passed here, whatever was committed since.";
// From the check to the end of the upload. A live deployment made later than this after the check isn't the check's own deploy.
const DEPLOY_WINDOW_MS = 30 * 60_000;
// The deploy starts seconds after the check; two clocks (this machine's and Cloudflare's) may differ a little.
const CLOCK_SLACK_MS = 2 * 60_000;
const TAG_VERSION = /^cloudflare-version:\s*(\S+)\s*$/m;

/** The tag's message, exactly as the publisher reads it (tagMessage and versionInTag in claude-workflow's publish-plan.mjs). */
export const tagMessage = ({ version, at, by = "deploy" }) => `live\n\ncloudflare-version: ${version}\nrecorded: ${at}\nby: ${by}\n`;

function wrangler(root) {
  const win = process.platform === "win32";
  const local = path.join(root, "node_modules", ".bin", win ? "wrangler.cmd" : "wrangler");
  const [command, args] = existsSync(local) ? [local, []] : ["bunx", ["wrangler"]];
  const asked = [...args, "deployments", "status", "--json"];
  const options = { cwd: root, encoding: "utf8", timeout: 120_000, windowsHide: true, shell: win };
  // On Windows the shell gets one line: Node warns about args beside shell: true (DEP0190), and the path can contain spaces.
  return win ? spawnSync([`"${command}"`, ...asked].join(" "), options) : spawnSync(command, asked, options);
}

/** What Cloudflare serves: { version, createdOn }. Throws when it can't be asked, and on a gradual deployment (two versions live). */
export function cloudflareDeployment(root, run = wrangler) {
  const r = run(root);
  const out = String(r.stdout ?? "");
  if (r.status !== 0 || !out.includes("{")) throw new Error(`Cloudflare couldn't be asked which version is live (\`wrangler deployments status --json\`; is wrangler signed in?): ${String(r.stderr || r.error?.message || out).trim().split("\n").slice(-3).join(" ")}`);
  const status = JSON.parse(out.slice(out.indexOf("{")));
  const versions = status.versions ?? [];
  if (versions.length !== 1) throw new Error(`Cloudflare serves ${versions.length} versions at once (a gradual deployment), so no single version can be recorded. Finish it first (one version at 100%).`);
  return { version: versions[0].version_id, createdOn: status.created_on, trigger: String(status.annotations?.["workers/triggered_by"] ?? "") };
}

// The publisher's checkout is a detached HEAD with docs/ from main, and it writes the tag itself after its own checks. A failure here must not look like a failed deploy.
function forPublisher(root, deployment) {
  try {
    return `Deploy record: Cloudflare serves version ${deployment(root).version}. SITE_KIT_PUBLISHER is set, so the live tag is left to the publisher.`;
  } catch (error) {
    return `Deploy record: SITE_KIT_PUBLISHER is set, so the live tag is left to the publisher (${error instanceof Error ? error.message : String(error)}).`;
  }
}

// Everything git and the server said (a refused key, the server's own sentence), on one line.
const reason = (err) => err.split("\n").map((l) => l.trim().replace(/\.$/, "")).filter(Boolean).join("; ").slice(0, 400);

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

// The check passed, the upload failed, and a fix was uploaded by hand: what is live was built from something no check passed.
// The fix was committed first (HEAD was elsewhere when the deployment was made), or uploaded first (its files are older than the deployment).
function byHandProblem(root, checked, live) {
  const short = checked.commit.slice(0, 7);
  const deployedAt = Date.parse(live.createdOn);
  const AGAIN_SCRIPT = "Nothing is recorded. Commit and push, then run the site's deploy script again, so the check and the record are for the same commit.";
  const moved = headElsewhere(root, { commit: checked.commit, checkedAt: Date.parse(checked.at), when: deployedAt });
  if (moved) return `HEAD moved from ${short} (the commit deploy-check passed) to ${moved.to.slice(0, 7)} at ${new Date(moved.at).toISOString()}, before Cloudflare's live deployment was made (${live.createdOn}): what is live may be built from ${moved.to.slice(0, 7)}, which no check passed. ${AGAIN_SCRIPT}`;
  const files = changedBefore(root, checked.commit, deployedAt);
  if (files.length === 0) return null;
  return `${files.length} file(s) were changed after deploy-check passed ${short} and before Cloudflare's live deployment was made at ${live.createdOn} (${files.slice(0, 5).join(", ")}${files.length > 5 ? ", ..." : ""}): what is live may be built with them, and ${short} doesn't have them. ${AGAIN_SCRIPT}`;
}

// Is what Cloudflare serves the deploy that followed this check? One passed check covers one deploy, made right after it.
function staleProblem(root, checked, live) {
  const short = checked.commit.slice(0, 7);
  if (checked.recorded) return checked.recorded === live.version ? null : `The check that passed here (${short}) was already recorded, as Cloudflare version ${checked.recorded}, and Cloudflare now serves ${live.version}: that came from another deploy (another machine, wrangler by hand, a rollback). Record it where it was deployed, or deploy again from here.`;
  const deployedAt = Date.parse(live.createdOn ?? "");
  const checkedAt = Date.parse(checked.at);
  if (!Number.isFinite(deployedAt)) return "Cloudflare's answer doesn't say when the live deployment was made (created_on), so it can't be matched to the check that passed here. Nothing is recorded.";
  if (/rollback/i.test(live.trigger ?? "")) return `Cloudflare's live deployment is a rollback, so the commit deploy-check passed (${short}) isn't what is live. Nothing is recorded: deploy again to put it live.`;
  if (deployedAt > checkedAt + DEPLOY_WINDOW_MS) return `Cloudflare's live deployment is from ${live.createdOn}, long after deploy-check passed here (${checked.at}): it came from another deploy (another machine, wrangler by hand), not from this check. Record it where it was deployed, or deploy again from here.`;
  if (deployedAt + CLOCK_SLACK_MS < checkedAt) return `Cloudflare's live deployment is from ${live.createdOn}, before deploy-check passed here (${checked.at}): the deploy after the check failed or never ran, so there is nothing new to record. Deploy again. (If a deploy did just succeed, this machine's clock is ahead: set it and deploy again.)`;
  const hand = byHandProblem(root, checked, live);
  if (hand) return hand;
  // The other machine may have recorded since: its tag counts, not the copy this folder last saw.
  git(root, "fetch", "--quiet", "origin", "+refs/tags/live:refs/tags/live");
  const tagged = git(root, "tag", "-l", "--format=%(contents)", "live").out;
  const taggedCommit = git(root, "rev-parse", "--verify", "--quiet", "live^{commit}").out;
  if (TAG_VERSION.exec(tagged)?.[1] === live.version && taggedCommit && taggedCommit !== checked.commit) return `The live tag already names Cloudflare version ${live.version}, on commit ${taggedCommit.slice(0, 7)}, and deploy-check last passed ${short}: no deploy has happened since that tag was written. Nothing is recorded again.`;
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
    throw new Error(`${error instanceof Error ? error.message : String(error)} ${AGAIN} Once that is fixed, ${RERUN.replace(/^Run/, "run")}`, { cause: error });
  }
  const stale = staleProblem(root, checked, live);
  if (stale) throw new Error(stale);
  must(git(root, "tag", "--force", "-a", "live", checked.commit, "-m", tagMessage({ version: live.version, at: now.toISOString() })), "git tag");
  must(git(root, "push", "--force", "origin", "refs/tags/live"), "The push of the live tag (it is written here, not on GitHub)");
  markRecorded(root, live.version);
  const moved = git(root, "rev-parse", "HEAD").out === checked.commit ? "" : " HEAD has moved since: the tag is on the commit deploy-check passed.";
  return `Deploy record: tag live is on ${checked.commit.slice(0, 7)} with Cloudflare version ${live.version}, and pushed.${moved}`;
}
