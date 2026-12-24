import { execFile } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { noteChecked } from "../checks/deploy/git.mjs";
import { cloudflareDeployment, recordDeploy, tagMessage } from "../checks/deploy/record.mjs";
import { fakeWrangler, GIT_ENV, git, site as plainSite, write } from "./deploy-fixtures.mjs";

Object.assign(process.env, GIT_ENV);

const bin = path.resolve("bin/site-kit.mjs");
const cli = (cwd, args, env = {}) => new Promise((resolve) => execFile(process.execPath, [bin, ...args], { cwd, env: { ...process.env, ...env } }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr })));
// A site where deploy-check passed a minute ago; `unchecked` is one where it never did.
const site = (files) => plainSite(files, {}, { checked: true });
const unchecked = (files) => plainSite(files);
const V1 = "11111111-1111-4111-8111-111111111111";
const V2 = "22222222-2222-4222-8222-222222222222";
const status = (...ids) => ({ id: "deployment", created_on: new Date().toISOString(), versions: ids.map((version_id, i) => ({ version_id, percentage: i === 0 ? 100 - 10 * (ids.length - 1) : 10 })) });
const serves = (version, createdOn = new Date().toISOString()) => () => ({ version, createdOn });
const tagIn = (repo) => git(repo, "tag", "-l", "--format=%(contents)", "live");
const hasTag = (repo) => git(repo, "tag", "-l", "live") === "live";
// The publisher's own reader of the tag (versionInTag in claude-workflow's publish-plan.mjs).
const versionInTag = (message) => /^cloudflare-version:\s*(\S+)\s*$/m.exec(String(message))?.[1] ?? null;

describe("site-kit deploy-record", () => {
  it("writes the annotated tag live on the checked commit with the version Cloudflare serves, and pushes it", async () => {
    const { dir, remote } = site();
    fakeWrangler(dir, status(V1));
    const r = await cli(dir, ["deploy-record"]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(`Deploy record: tag live is on ${git(dir, "rev-parse", "HEAD").slice(0, 7)} with Cloudflare version ${V1}, and pushed.\n`);
    expect(git(remote, "rev-parse", "live^{commit}")).toBe(git(dir, "rev-parse", "HEAD"));
    expect(git(remote, "cat-file", "-t", "live")).toBe("tag");
    expect(tagIn(remote)).toMatch(new RegExp(`^live\\n\\ncloudflare-version: ${V1}\\nrecorded: \\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z\\nby: deploy$`));
    expect(versionInTag(tagIn(remote))).toBe(V1);
  });

  it("writes exactly the message the publisher writes, with its own name", () => {
    expect(tagMessage({ version: V1, at: "2026-12-24T10:00:00.000Z" })).toBe(`live\n\ncloudflare-version: ${V1}\nrecorded: 2026-12-24T10:00:00.000Z\nby: deploy\n`);
  });

  it("moves the tag on the next deploy, here and on the remote", () => {
    const { dir, remote } = site({ "a.txt": "1" });
    recordDeploy(dir, { deployment: serves(V1) });
    write(dir, { "a.txt": "2" });
    git(dir, "commit", "-am", "next");
    git(dir, "push");
    noteChecked(dir);
    recordDeploy(dir, { deployment: serves(V2) });
    expect(git(remote, "rev-parse", "live^{commit}")).toBe(git(dir, "rev-parse", "HEAD"));
    expect(versionInTag(tagIn(remote))).toBe(V2);
  });

  it("reads the version after whatever wrangler prints before the JSON", () => {
    const { dir } = site();
    fakeWrangler(dir, `wrangler 5.0.0\n-------------\n${JSON.stringify(status(V1), null, 2)}\n`);
    expect(cloudflareDeployment(dir).version).toBe(V1);
  });
});

describe("the tag names the commit that was deployed, never whatever HEAD has become", () => {
  it("run again later, after more commits, it tags the commit deploy-check passed and says HEAD has moved", () => {
    const { dir, remote } = site({ "a.txt": "1" });
    const deployed = git(dir, "rev-parse", "HEAD");
    write(dir, { "a.txt": "wip" });
    git(dir, "commit", "-am", "wip, never deployed");
    git(dir, "push");
    write(dir, { "a.txt": "and uncommitted work" });
    const line = recordDeploy(dir, { deployment: serves(V1) });
    expect(line).toContain(`tag live is on ${deployed.slice(0, 7)}`);
    expect(line).toContain("HEAD has moved since");
    expect(git(remote, "rev-parse", "live^{commit}")).toBe(deployed);
  });

  it("refuses when deploy-check never passed here: a dirty tree or an unpushed commit never gets that far", async () => {
    const { dir, remote } = unchecked({ "a.txt": "1" });
    fakeWrangler(dir, status(V1));
    const r = await cli(dir, ["deploy-record"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("`site-kit deploy-check` hasn't passed in this folder");
    expect(r.stderr).toContain("Commit, push, and deploy again");
    expect(hasTag(dir)).toBe(false);
    expect(hasTag(remote)).toBe(false);
  });

  it("refuses when the live deployment is older than the check: the deploy after it failed or never ran", () => {
    const { dir, remote } = site();
    const lastWeek = new Date(Date.now() - 7 * 86_400_000).toISOString();
    expect(() => recordDeploy(dir, { deployment: serves(V1, lastWeek) })).toThrow(/before deploy-check passed here.*nothing new to record/);
    expect(hasTag(remote)).toBe(false);
  });

  it("refuses to move the tag to another commit for a version it already names: no deploy happened in between", () => {
    const { dir, remote } = site({ "a.txt": "1" });
    recordDeploy(dir, { deployment: serves(V1) });
    const deployed = git(dir, "rev-parse", "HEAD");
    write(dir, { "a.txt": "2" });
    git(dir, "commit", "-am", "checked, and its deploy failed");
    git(dir, "push");
    noteChecked(dir, new Date(Date.now() - 60_000));
    expect(() => recordDeploy(dir, { deployment: serves(V1) })).toThrow(/already names Cloudflare version .* no deploy has happened since/);
    expect(git(remote, "rev-parse", "live^{commit}")).toBe(deployed);
  });

  it("refuses when the checked commit is on no remote branch any more", () => {
    const { dir, remote } = unchecked({ "a.txt": "1" });
    write(dir, { "a.txt": "2" });
    git(dir, "commit", "-am", "not pushed");
    noteChecked(dir);
    expect(() => recordDeploy(dir, { deployment: serves(V1) })).toThrow(/is on no remote branch/);
    expect(hasTag(remote)).toBe(false);
  });

  it("refuses a folder that isn't a git repository", () => {
    const { dir } = site();
    expect(() => recordDeploy(path.dirname(dir), { deployment: serves(V1) })).toThrow(/isn't a git repository/);
  });
});

describe("the publisher's own checkout (SITE_KIT_PUBLISHER=1)", () => {
  it("prints the version and writes no tag, on a detached HEAD with docs/ from main", async () => {
    const { dir, remote } = site({ "docs/releases.json": "{}" });
    fakeWrangler(dir, status(V1));
    git(dir, "checkout", "--detach");
    write(dir, { "docs/releases.json": '{"releases":[]}' });
    const r = await cli(dir, ["deploy-record"], { SITE_KIT_PUBLISHER: "1" });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`Cloudflare serves version ${V1}`);
    expect(r.stdout).toContain("left to the publisher");
    expect(hasTag(dir)).toBe(false);
    expect(hasTag(remote)).toBe(false);
  });

  it("never fails there: the publisher would read a failure as a failed deploy, and the site is live", async () => {
    const { dir } = unchecked();
    fakeWrangler(dir, "not signed in", 1);
    const r = await cli(dir, ["deploy-record"], { SITE_KIT_PUBLISHER: "1" });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("left to the publisher");
    expect(hasTag(dir)).toBe(false);
  });
});

describe("what Cloudflare answers", () => {
  it("refuses a gradual deployment (two versions live) and writes no tag", async () => {
    const { dir, remote } = site();
    fakeWrangler(dir, status(V1, V2));
    const r = await cli(dir, ["deploy-record"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Cloudflare serves 2 versions at once (a gradual deployment)");
    expect(r.stderr.match(/Run `site-kit deploy-record` again/g)).toHaveLength(1);
    expect(hasTag(dir)).toBe(false);
    expect(hasTag(remote)).toBe(false);
  });

  it("refuses when wrangler can't be asked, and says to run it again", async () => {
    const { dir } = site();
    fakeWrangler(dir, "", 1);
    const r = await cli(dir, ["deploy-record"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Cloudflare couldn't be asked which version is live");
    expect(r.stderr).toContain("Run `site-kit deploy-record` again");
    expect(hasTag(dir)).toBe(false);
  });
});

describe("the deploy worked and the record didn't", () => {
  it("says the site is live, gives git's own reason, and the second run fixes it", () => {
    const { dir, remote } = site();
    git(dir, "remote", "set-url", "--push", "origin", path.join(remote, "nowhere"));
    expect(() => recordDeploy(dir, { deployment: serves(V1) })).toThrow(/The push of the live tag.*failed \(fatal: .*\)\. The site is live and this deploy isn't recorded.*Run `site-kit deploy-record` again/s);
    expect(hasTag(remote)).toBe(false);
    git(dir, "remote", "set-url", "--push", "origin", remote);
    expect(recordDeploy(dir, { deployment: serves(V1) })).toContain("and pushed");
    expect(versionInTag(tagIn(remote))).toBe(V1);
  });

  it("takes no option", async () => {
    const r = await cli(site().dir, ["deploy-record", "--force"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Unknown option --force");
  });
});
