// site-kit deploy-record: after a deploy that succeeded, the annotated git tag `live` on HEAD names the Cloudflare version that is live.
// The weekly publisher builds from that tag and stops when Cloudflare serves another version than it names.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { git, headProblems } from "./git.mjs";

const AGAIN = "The site is live and this deploy isn't recorded, so the weekly publisher will stop with \"a deploy by hand\".";

/** The tag's message, exactly as the publisher reads it (tagMessage and versionInTag in claude-workflow's publish-plan.mjs). */
export const tagMessage = ({ version, at, by = "deploy" }) => `live\n\ncloudflare-version: ${version}\nrecorded: ${at}\nby: ${by}\n`;

function wrangler(root) {
  const win = process.platform === "win32";
  const local = path.join(root, "node_modules", ".bin", win ? "wrangler.cmd" : "wrangler");
  const [command, args] = existsSync(local) ? [local, []] : ["bunx", ["wrangler"]];
  // shell: true on Windows joins the args unquoted, and the path can contain spaces.
  return spawnSync(win ? `"${command}"` : command, [...args, "deployments", "status", "--json"], { cwd: root, encoding: "utf8", timeout: 120_000, windowsHide: true, shell: win });
}

/** The one version Cloudflare serves. Throws when it can't be asked, and on a gradual deployment (two versions live). */
export function cloudflareVersion(root, run = wrangler) {
  const r = run(root);
  const out = String(r.stdout ?? "");
  if (r.status !== 0 || !out.includes("{")) throw new Error(`Cloudflare couldn't be asked which version is live (\`wrangler deployments status --json\`; is wrangler signed in?): ${String(r.stderr || r.error?.message || out).trim().split("\n").slice(-3).join(" ")}`);
  const versions = JSON.parse(out.slice(out.indexOf("{"))).versions ?? [];
  if (versions.length !== 1) throw new Error(`Cloudflare serves ${versions.length} versions at once (a gradual deployment), so no single version can be recorded. Finish it (one version at 100%), then run \`site-kit deploy-record\` again.`);
  return versions[0].version_id;
}

// The publisher's checkout is a detached HEAD with docs/ from main, and it writes the tag itself after its own checks. A failure here must not look like a failed deploy.
function forPublisher(root, version) {
  try {
    return `Deploy record: Cloudflare serves version ${version(root)}. SITE_KIT_PUBLISHER is set, so the live tag is left to the publisher.`;
  } catch (error) {
    return `Deploy record: SITE_KIT_PUBLISHER is set, so the live tag is left to the publisher (${error instanceof Error ? error.message : String(error)}).`;
  }
}

function must(result, what) {
  if (!result.ok) throw new Error(`${what} failed: ${result.err.split("\n").slice(-2).join(" ")}. ${AGAIN} Run \`site-kit deploy-record\` again, by hand, before anything else is committed here.`);
}

/** Writes and pushes the `live` tag. Returns the line to print; throws, with what to do, when the deploy can't be recorded. */
export function recordDeploy(root, { env = process.env, version = cloudflareVersion, now = new Date() } = {}) {
  if (env.SITE_KIT_PUBLISHER === "1") return forPublisher(root, version);
  const problems = headProblems(root);
  if (problems.length > 0) throw new Error(`${problems.join(" ")} ${AGAIN} Commit, push, and deploy again.`);
  let id;
  try {
    id = version(root);
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)} ${AGAIN} Run \`site-kit deploy-record\` again, by hand, once that is fixed.`, { cause: error });
  }
  must(git(root, "tag", "--force", "-a", "live", "HEAD", "-m", tagMessage({ version: id, at: now.toISOString() })), "git tag");
  must(git(root, "push", "--force", "origin", "refs/tags/live"), "The push of the live tag (the tag is written here, not on GitHub)");
  return `Deploy record: tag live is on ${git(root, "rev-parse", "--short", "HEAD").out} with Cloudflare version ${id}, and pushed.`;
}
