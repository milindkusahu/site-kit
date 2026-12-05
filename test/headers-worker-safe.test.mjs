import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// A Cloudflare Worker imports `@milindkusahu/site-kit/headers` to set its
// response headers, and the Workers runtime has no `node:*` modules unless the
// project turns on nodejs_compat. A static `node:` import in this module makes
// `wrangler dev` and `wrangler deploy` fail with `No such module "node:crypto"`
// (morsecodeconvert.com, 1.31.0). Build-time helpers load Node modules inside
// the function that needs them instead.
describe("site-kit headers in a Worker", () => {
  it("has no static node: import", () => {
    const source = readFileSync(new URL("../headers/security.mjs", import.meta.url), "utf8");
    expect(source.match(/^\s*import\s[^;]*?from\s+["']node:[^"']+["']/gm) ?? []).toEqual([]);
  });
});
