import { execFile } from "node:child_process";
import { utimesSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { noteChecked, readChecked } from "../checks/deploy/git.mjs";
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
const serves = (version, createdOn = new Date().toISOString(), trigger = "deployment") => () => ({ version, createdOn, trigger });
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const HOUR = 3_600_000;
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
    const line = recordDeploy(dir, { deployment: serves(V1, ago(30_000)) });
    expect(line).toContain(`tag live is on ${deployed.slice(0, 7)}`);
    expect(line).toContain("HEAD has moved since");
    expect(git(remote, "rev-parse", "live^{commit}")).toBe(deployed);
  });

  it("refuses when HEAD moved before the live deployment was made: the check passed, the upload failed, a fix was uploaded by hand", () => {
    const { dir, remote } = site({ "a.txt": "1" });
    const checked = git(dir, "rev-parse", "--short=7", "HEAD");
    write(dir, { "a.txt": "the fix" });
    git(dir, "commit", "-am", "fix, uploaded by hand");
    git(dir, "push");
    const fix = git(dir, "rev-parse", "--short=7", "HEAD");
    const soon = new Date(Date.now() + 5_000).toISOString();
    expect(() => recordDeploy(dir, { deployment: serves(V1, soon) })).toThrow(new RegExp(`HEAD moved from ${checked} \\(the commit deploy-check passed\\) to ${fix} .*Nothing is recorded`));
    expect(hasTag(remote)).toBe(false);
  });

  it("refuses when a file was changed after the check and before the live deployment, committed since or not: the fix was uploaded by hand first", () => {
    const { dir, remote } = site({ "wrangler.jsonc": "{ broken }" });
    write(dir, { "wrangler.jsonc": "{ fixed }", "new-file.txt": "x" });
    for (const name of ["wrangler.jsonc", "new-file.txt"]) utimesSync(path.join(dir, name), new Date(Date.now() - 40_000), new Date(Date.now() - 40_000));
    const uploaded = serves(V1, ago(20_000));
    const refusal = /2 file\(s\) were changed after deploy-check passed [0-9a-f]{7} and before Cloudflare's live deployment was made at \S+ \(new-file\.txt, wrangler\.jsonc\).*Nothing is recorded/;
    expect(() => recordDeploy(dir, { deployment: uploaded })).toThrow(refusal);
    git(dir, "add", "-A");
    git(dir, "commit", "-m", "the fix that made it work");
    git(dir, "push");
    expect(() => recordDeploy(dir, { deployment: uploaded })).toThrow(refusal);
    expect(hasTag(dir)).toBe(false);
    expect(hasTag(remote)).toBe(false);
  });

  it("refuses when HEAD was on another branch while the live deployment was made, also once it is back on the checked commit", () => {
    const { dir, remote } = site({ "a.txt": "1" });
    const checked = git(dir, "rev-parse", "--short=7", "HEAD");
    // The reflog takes its times from the committer date: away 50 s ago, the fix 45 s ago, the upload 20 s ago, back now.
    const at = (ms, ...args) => {
      process.env.GIT_COMMITTER_DATE = ago(ms);
      try {
        return git(dir, ...args);
      } finally {
        delete process.env.GIT_COMMITTER_DATE;
      }
    };
    at(50_000, "checkout", "-q", "-b", "fix");
    write(dir, { "a.txt": "the fix" });
    at(45_000, "commit", "-qam", "fix, uploaded from this branch");
    const fix = git(dir, "rev-parse", "--short=7", "HEAD");
    git(dir, "push", "-q", "origin", "fix");
    git(dir, "checkout", "-q", "main");
    expect(() => recordDeploy(dir, { deployment: serves(V1, ago(20_000)) })).toThrow(new RegExp(`HEAD moved from ${checked} \\(the commit deploy-check passed\\) to ${fix} .*Nothing is recorded`));
    expect(hasTag(remote)).toBe(false);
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
    expect(() => recordDeploy(dir, { deployment: serves(V1, lastWeek) })).toThrow(/before deploy-check passed here.*nothing new to record.*this machine's clock is ahead/);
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

  it("one passed check covers one deploy: once recorded, another version on Cloudflare isn't this folder's to record", () => {
    const { dir, remote } = site();
    recordDeploy(dir, { deployment: serves(V1) });
    expect(readChecked(dir).recorded).toBe(V1);
    expect(recordDeploy(dir, { deployment: serves(V1) })).toContain("and pushed");
    expect(() => recordDeploy(dir, { deployment: serves(V2) })).toThrow(/was already recorded, as Cloudflare version 1111.*now serves 2222.*another deploy/);
    expect(versionInTag(tagIn(remote))).toBe(V1);
  });

  it("refuses a deployment made long after the check: it came from another machine or from wrangler by hand", () => {
    const { dir, remote } = plainSite();
    noteChecked(dir, new Date(Date.now() - 3 * HOUR));
    expect(() => recordDeploy(dir, { deployment: serves(V1, ago(60_000)) })).toThrow(/long after deploy-check passed here.*another deploy/);
    expect(recordDeploy(dir, { deployment: serves(V1, ago(3 * HOUR - 5 * 60_000)) })).toContain("and pushed");
    expect(versionInTag(tagIn(remote))).toBe(V1);
  });

  it("refuses when the live deployment is a rollback, or doesn't say when it was made", () => {
    const { dir, remote } = site();
    expect(() => recordDeploy(dir, { deployment: serves(V1, new Date().toISOString(), "rollback") })).toThrow(/is a rollback.*isn't what is live/);
    expect(() => recordDeploy(dir, { deployment: () => ({ version: V1 }) })).toThrow(/doesn't say when the live deployment was made/);
    expect(hasTag(remote)).toBe(false);
  });

  it("never replaces the tag the other machine pushed for the version that is live", () => {
    const mac = site({ "a.txt": "1" });
    const pc = plainSite();
    git(pc.dir, "remote", "set-url", "origin", mac.remote);
    git(pc.dir, "fetch", "origin");
    git(pc.dir, "reset", "--hard", "origin/main");
    write(pc.dir, { "a.txt": "2" });
    git(pc.dir, "commit", "-am", "deployed from the PC");
    git(pc.dir, "push", "origin", "main");
    noteChecked(pc.dir, new Date(Date.now() - 60_000));
    recordDeploy(pc.dir, { deployment: serves(V2) });
    const deployed = git(pc.dir, "rev-parse", "HEAD");
    expect(() => recordDeploy(mac.dir, { deployment: serves(V2) })).toThrow(/already names Cloudflare version 2222.*on commit/);
    expect(git(mac.remote, "rev-parse", "live^{commit}")).toBe(deployed);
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
    expect(r.stderr.match(/deploy-record` again/g)).toHaveLength(1);
    expect(hasTag(dir)).toBe(false);
    expect(hasTag(remote)).toBe(false);
  });

  it("refuses when wrangler can't be asked, and says to run it again", async () => {
    const { dir } = site();
    fakeWrangler(dir, "", 1);
    const r = await cli(dir, ["deploy-record"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Cloudflare couldn't be asked which version is live");
    expect(r.stderr).toContain("Once that is fixed, run `bunx site-kit deploy-record` again by hand");
    expect(hasTag(dir)).toBe(false);
  });
});

describe("the deploy worked and the record didn't", () => {
  it("says the deploy isn't recorded, gives everything git said, and the second run fixes it", () => {
    const { dir, remote } = site();
    git(dir, "remote", "set-url", "--push", "origin", path.join(remote, "nowhere"));
    expect(() => recordDeploy(dir, { deployment: serves(V1) })).toThrow(/The push of the live tag.*failed \(fatal: .*; fatal: Could not read from remote repository.*\)\. If a deploy just went live, it isn't recorded.*Run `bunx site-kit deploy-record` again by hand, in this folder on this machine/s);
    expect(hasTag(remote)).toBe(false);
    git(dir, "remote", "set-url", "--push", "origin", remote);
    expect(recordDeploy(dir, { deployment: serves(V1) })).toContain("and pushed");
    expect(versionInTag(tagIn(remote))).toBe(V1);
  });

  it("prints its usage for --help and -h", async () => {
    for (const flag of ["--help", "-h"]) {
      const r = await cli(site().dir, ["deploy-record", flag]);
      expect(r.code).toBe(0);
      expect(r.stdout).toContain("Usage: site-kit deploy-record");
    }
  });

  it("gives a remote that never answers 30 seconds, not for ever", async () => {
    const { dir, remote } = site();
    const silent = createServer(() => {});
    await new Promise((resolve) => silent.listen(0, "127.0.0.1", resolve));
    git(dir, "remote", "set-url", "--push", "origin", `http://127.0.0.1:${silent.address().port}/site.git`);
    fakeWrangler(dir, status(V1));
    try {
      const started = Date.now();
      const r = await cli(dir, ["deploy-record"], { SITE_KIT_GIT_MS: "1500" });
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("The push of the live tag");
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(hasTag(remote)).toBe(false);
    } finally {
      silent.closeAllConnections();
      silent.close();
    }
  }, 20_000);

  it("takes no option", async () => {
    const r = await cli(site().dir, ["deploy-record", "--force"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Unknown option --force");
  });
});
