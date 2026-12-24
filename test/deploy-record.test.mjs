import { execFile } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cloudflareVersion, recordDeploy, tagMessage } from "../checks/deploy/record.mjs";
import { fakeWrangler, GIT_ENV, git, site, write } from "./deploy-fixtures.mjs";

Object.assign(process.env, GIT_ENV);

const bin = path.resolve("bin/site-kit.mjs");
const cli = (cwd, args, env = {}) => new Promise((resolve) => execFile(process.execPath, [bin, ...args], { cwd, env: { ...process.env, ...env } }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr })));
const V1 = "11111111-1111-4111-8111-111111111111";
const V2 = "22222222-2222-4222-8222-222222222222";
const status = (...ids) => ({ id: "deployment", versions: ids.map((version_id, i) => ({ version_id, percentage: i === 0 ? 100 - 10 * (ids.length - 1) : 10 })) });
const tagIn = (repo) => git(repo, "tag", "-l", "--format=%(contents)", "live");
const hasTag = (repo) => git(repo, "tag", "-l", "live") === "live";
// The publisher's own reader of the tag (versionInTag in claude-workflow's publish-plan.mjs).
const versionInTag = (message) => /^cloudflare-version:\s*(\S+)\s*$/m.exec(String(message))?.[1] ?? null;

describe("site-kit deploy-record", () => {
  it("writes the annotated tag live on HEAD with the version Cloudflare serves, and pushes it", async () => {
    const { dir, remote } = site();
    fakeWrangler(dir, status(V1));
    const r = await cli(dir, ["deploy-record"]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(`Deploy record: tag live is on ${git(dir, "rev-parse", "--short", "HEAD")} with Cloudflare version ${V1}, and pushed.\n`);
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
    recordDeploy(dir, { version: () => V1 });
    write(dir, { "a.txt": "2" });
    git(dir, "commit", "-am", "next");
    git(dir, "push");
    recordDeploy(dir, { version: () => V2 });
    expect(git(remote, "rev-parse", "live^{commit}")).toBe(git(dir, "rev-parse", "HEAD"));
    expect(versionInTag(tagIn(remote))).toBe(V2);
  });

  it("reads the version after whatever wrangler prints before the JSON", () => {
    const { dir } = site();
    fakeWrangler(dir, `wrangler 5.0.0\n-------------\n${JSON.stringify(status(V1), null, 2)}\n`);
    expect(cloudflareVersion(dir)).toBe(V1);
  });
});

describe("HEAD isn't what was deployed", () => {
  it("refuses a dirty tree: no tag, exit 1, and what to do", async () => {
    const { dir, remote } = site({ "a.txt": "1" });
    fakeWrangler(dir, status(V1));
    write(dir, { "a.txt": "changed" });
    const r = await cli(dir, ["deploy-record"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("1 uncommitted change(s) (a.txt)");
    expect(r.stderr).toContain("Commit, push, and deploy again.");
    expect(hasTag(dir)).toBe(false);
    expect(hasTag(remote)).toBe(false);
  });

  it("refuses a commit ahead of origin/main", () => {
    const { dir, remote } = site({ "a.txt": "1" });
    write(dir, { "a.txt": "2" });
    git(dir, "commit", "-am", "not pushed");
    expect(() => recordDeploy(dir, { version: () => V1 })).toThrow(/HEAD isn't pushed.*Commit, push, and deploy again\./);
    expect(hasTag(dir)).toBe(false);
    expect(hasTag(remote)).toBe(false);
  });

  it("refuses a folder that isn't a git repository", () => {
    const { dir } = site();
    expect(() => recordDeploy(path.dirname(dir), { version: () => V1 })).toThrow(/isn't a git repository/);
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
    const { dir } = site();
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
  it("says the site is live and to run deploy-record again when the push fails, and the second run fixes it", () => {
    const { dir, remote } = site();
    git(dir, "remote", "set-url", "--push", "origin", path.join(remote, "nowhere"));
    expect(() => recordDeploy(dir, { version: () => V1 })).toThrow(/The push of the live tag.*failed.*The site is live and this deploy isn't recorded.*Run `site-kit deploy-record` again/s);
    expect(hasTag(remote)).toBe(false);
    git(dir, "remote", "set-url", "--push", "origin", remote);
    expect(recordDeploy(dir, { version: () => V1 })).toContain("and pushed");
    expect(versionInTag(tagIn(remote))).toBe(V1);
  });

  it("takes no option", async () => {
    const r = await cli(site().dir, ["deploy-record", "--force"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Unknown option --force");
  });
});
