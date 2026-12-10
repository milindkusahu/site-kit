import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkIndexNowKey } from "../checks/audit/technical.mjs";

const KEY = "abcdef1234567890";
let server;
let base;
let served = {};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const body = served[req.url];
    res.writeHead(body === undefined ? 404 : 200, { "content-type": "text/plain" });
    res.end(body ?? "nope");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => server.close());

function project({ config, file }) {
  const root = mkdtempSync(path.join(os.tmpdir(), "sk-indexnow-"));
  writeFileSync(path.join(root, "site-kit.config.json"), JSON.stringify(config ?? {}));
  mkdirSync(path.join(root, "public"));
  if (file) writeFileSync(path.join(root, "public", `${file}.txt`), file);
  return root;
}

async function run(root) {
  const problems = [];
  await checkIndexNowKey({ base, fail: (rule, url, message) => problems.push({ rule, url, message }) }, root);
  return problems;
}

describe("tech/indexnow-key", () => {
  it("fails when no key is configured or found", async () => {
    const problems = await run(project({}));
    expect(problems).toHaveLength(1);
    expect(problems[0].rule).toBe("tech/indexnow-key");
  });

  it("passes a configured key that the site serves", async () => {
    served = { [`/${KEY}.txt`]: KEY };
    expect(await run(project({ config: { indexnow: { key: KEY } } }))).toEqual([]);
  });

  it("passes a bare public key file that the site serves", async () => {
    served = { [`/${KEY}.txt`]: `${KEY}\n` };
    expect(await run(project({ file: KEY }))).toEqual([]);
  });

  it("fails when the file is missing or holds something else", async () => {
    const root = project({ config: { indexnow: { key: KEY } } });
    served = {};
    expect((await run(root))[0].message).toContain("404");
    served = { [`/${KEY}.txt`]: "other" };
    expect((await run(root))[0].message).toContain("doesn't hold");
  });

  it("fails a malformed configured key", async () => {
    const problems = await run(project({ config: { indexnow: { key: "x" } } }));
    expect(problems[0].message).toContain("8 to 128");
  });
});
