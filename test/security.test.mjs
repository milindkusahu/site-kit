import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { headerOptions } from "../bin/config.mjs";
import { scanRepo, scanText } from "../checks/secrets.mjs";
import { createHash } from "node:crypto";
import { headerProblems, headersFile, inlineScriptHashes, securityHeaders } from "../headers/security.mjs";

const fake = (...parts) => parts.join("");

describe("secret scanner", () => {
  it.each([
    ["AWS access key", fake("AKIA", "IOSFODNN7EXAMPLE")],
    ["GitHub token", fake("ghp_", "a".repeat(36))],
    ["Google API key", fake("AIza", "b".repeat(35))],
    ["Stripe live key", fake("sk_live_", "c".repeat(24))],
    ["Slack token", fake("xoxb-", "1234567890-abc")],
    ["Private key", fake("-----BEGIN RSA ", "PRIVATE KEY-----")],
    ["Credentials in a URL", fake("https://admin:", "hunter2pass@db.example.com")],
    ["Hard-coded secret", fake('const apiKey = "', "Zx9".repeat(8), '"')],
  ])("finds a %s", (name, line) => {
    expect(scanText(line)).toContain(name);
  });

  it("ignores ordinary code and env lookups", () => {
    expect(scanText('const apiKey = process.env["API_KEY"] ?? "";')).toEqual([]);
    expect(scanText("https://example.com/path?q=1")).toEqual([]);
    expect(scanText('password: "short"')).toEqual([]);
  });

  it("scans a repo, flags a tracked .env and honours .secrets-allow", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "secrets-"));
    execFileSync("git", ["init", "-q"], { cwd: dir });
    const token = fake("ghp_", "z".repeat(36));
    writeFileSync(path.join(dir, "a.ts"), `export const t = "${token}";\n`);
    writeFileSync(path.join(dir, ".env"), "X=1\n");
    writeFileSync(path.join(dir, ".env.example"), "X=\n");
    execFileSync("git", ["add", ".env"], { cwd: dir });
    const found = scanRepo(dir).map((f) => `${f.file}:${f.name}`);
    expect(found).toContain("a.ts:GitHub token");
    expect(found).toContain(".env:.env file tracked by git");
    expect(found.some((f) => f.startsWith(".env.example"))).toBe(false);
    writeFileSync(path.join(dir, ".secrets-allow"), `${token}\n`);
    expect(scanRepo(dir).map((f) => f.file)).not.toContain("a.ts");
  });

  it("flags a tracked .env file with two suffixes, like .env.production.local", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "secrets-"));
    execFileSync("git", ["init", "-q"], { cwd: dir });
    writeFileSync(path.join(dir, ".env.production.local"), `TOKEN=${fake("ghp_", "y".repeat(36))}\n`);
    writeFileSync(path.join(dir, ".env.production.example"), "TOKEN=\n");
    execFileSync("git", ["add", ".env.production.local"], { cwd: dir });
    const found = scanRepo(dir).map((f) => `${f.file}:${f.name}`);
    expect(found).toContain(".env.production.local:.env file tracked by git");
    expect(found.some((f) => f.startsWith(".env.production.example"))).toBe(false);
  });

  it("says whether a .env file is tracked or only not ignored", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "secrets-"));
    execFileSync("git", ["init", "-q"], { cwd: dir });
    writeFileSync(path.join(dir, ".env"), "X=1\n");
    writeFileSync(path.join(dir, ".env.production.local"), "X=1\n");
    writeFileSync(path.join(dir, ".env.ignored"), "X=1\n");
    writeFileSync(path.join(dir, ".gitignore"), ".env.ignored\n");
    execFileSync("git", ["add", ".env"], { cwd: dir });
    const found = scanRepo(dir).map((f) => `${f.file}:${f.name}`);
    expect(found).toContain(".env:.env file tracked by git");
    expect(found).toContain(".env.production.local:.env file not ignored by git");
    expect(found.some((f) => f.startsWith(".env.production.local:.env file tracked"))).toBe(false);
    expect(found.some((f) => f.startsWith(".env.ignored"))).toBe(false);
  });

  it("scans files whose names aren't ASCII", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "secrets-"));
    execFileSync("git", ["init", "-q"], { cwd: dir });
    writeFileSync(path.join(dir, "guía.md"), `token: ${fake("ghp_", "x".repeat(36))}\n`);
    expect(scanRepo(dir).map((f) => `${f.file}:${f.name}`)).toContain("guía.md:GitHub token");
  });
});

const asHeaders = (list) => new Headers(list.map((h) => [h.key, h.value]));

describe("security headers", () => {

  it("ships a policy the audit accepts, with or without ads", () => {
    expect(headerProblems(asHeaders(securityHeaders()))).toEqual([]);
    expect(headerProblems(asHeaders(securityHeaders({ ads: "adsense", analytics: true })))).toEqual([]);
  });

  it("lets GA4 send its Google signals beacons only when analytics is on", () => {
    const csp = (options) => securityHeaders(options).find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    const connect = csp({ analytics: true }).match(/connect-src ([^;]+)/)?.[1].split(" ") ?? [];
    expect(connect).toEqual(expect.arrayContaining(["https://www.google.com", "https://*.g.doubleclick.net", "https://*.googletagmanager.com"]));
    expect(csp({})).not.toContain("google.com");
  });

  it("locks frames and plugins when ads are off, and opens frames only when ads are on", () => {
    const off = securityHeaders().find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    const on = securityHeaders({ ads: "adsense" }).find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    expect(off).toContain("frame-src 'none'");
    expect(off).toContain("object-src 'none'");
    expect(off).not.toContain("unsafe-eval");
    expect(on).toContain("frame-src https:");
    expect(securityHeaders({ dev: true }).find((h) => h.key === "Content-Security-Policy")?.value).toContain("unsafe-eval");
  });

  it("frames only the https origins a site names, and nothing else", () => {
    const csp = (options) => securityHeaders(options).find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    expect(csp({ frames: ["https://www.youtube-nocookie.com"] })).toContain("frame-src https://www.youtube-nocookie.com;");
    expect(csp({ frames: [] })).toContain("frame-src 'none'");
    expect(csp({ ads: "adsense", frames: ["https://www.youtube-nocookie.com"] })).toContain("frame-src https:;");
    expect(() => securityHeaders({ frames: ["*"] })).toThrow(/https origin/);
    expect(() => securityHeaders({ frames: ["http://a.com"] })).toThrow(/https origin/);
    expect(headerProblems(asHeaders(securityHeaders({ frames: ["https://www.youtube-nocookie.com"] })))).toEqual([]);
    expect(headerOptions({ frames: ["https://www.youtube-nocookie.com"] }, {}).frames).toEqual(["https://www.youtube-nocookie.com"]);
  });

  it("allows WebAssembly only when a site asks for it, never general eval", () => {
    const wasm = securityHeaders({ wasm: true }).find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    expect(wasm).toContain("'wasm-unsafe-eval'");
    expect(wasm).not.toMatch(/'unsafe-eval'/);
    expect(securityHeaders().find((h) => h.key === "Content-Security-Policy")?.value).not.toContain("wasm");
    expect(headerProblems(asHeaders(securityHeaders({ wasm: true })))).toEqual([]);
  });

  it("catches missing and weak headers", () => {
    const weak = new Headers({ "content-security-policy": "script-src *", "cross-origin-embedder-policy": "require-corp" });
    const problems = headerProblems(weak).join("\n");
    expect(problems).toContain("Missing strict-transport-security");
    expect(problems).toContain("object-src 'none'");
    expect(problems).toContain("any origin");
    expect(problems).toContain("Cross-Origin-Embedder-Policy");
  });

  it("accepts the embedder policy on a page that holds the tool, and nothing else there", () => {
    const headers = asHeaders(securityHeaders());
    headers.set("cross-origin-embedder-policy", "require-corp");
    expect(headerProblems(headers, { holdsTool: true })).toEqual([]);
    expect(headerProblems(headers)).toHaveLength(1);
    headers.delete("referrer-policy");
    expect(headerProblems(headers, { holdsTool: true })).toEqual(["Missing referrer-policy header."]);
  });

  it("points agents at llms.txt with a Link header on every path", () => {
    const link = securityHeaders().find((h) => h.key === "Link")?.value ?? "";
    expect(link).toContain('</llms.txt>; rel="describedby"; type="text/markdown"');
    expect(headersFile()).toContain('  Link: </llms.txt>; rel="describedby"');
  });

  it("leaves the Link header out for a site that doesn't serve llms.txt", () => {
    expect(securityHeaders({ agentLinks: false }).some((h) => h.key === "Link")).toBe(false);
    expect(headersFile({ agentLinks: false })).not.toContain("Link:");
    expect(headerOptions({ agentLinks: false }, {}).agentLinks).toBe(false);
    expect(headerOptions({}, {}).agentLinks).toBe(true);
  });

  it("writes a Cloudflare _headers file covering every path", () => {
    const file = headersFile();
    expect(file.startsWith("/*\n")).toBe(true);
    expect(file).toContain("  Content-Security-Policy: ");
    expect(file).toContain("immutable");
  });
});

describe("script hashes", () => {
  const sha = (body) => `sha256-${createHash("sha256").update(body, "utf8").digest("base64")}`;
  const theme = 'try{document.documentElement.dataset.theme="dark"}catch(e){}';
  const island = "(function(){self.Astro=self.Astro||{}})();";

  it("hashes each inline script once, exactly as written, and skips external, data and empty scripts", () => {
    const html = [
      `<script>${theme}</script>`,
      `<script type="module">${island}</script>`,
      `<script>${theme}</script>`,
      '<script type="module" src="/_astro/a.js"></script>',
      '<script type="application/ld+json">{"@type":"WebPage"}</script>',
      '<script type="speculationrules">{"prefetch":[]}</script>',
      "<script></script>",
    ].join("\n");
    expect(inlineScriptHashes(html)).toEqual([sha(theme), sha(island)].sort());
  });

  it("hashes non-ASCII script text as UTF-8, the way browsers do", () => {
    expect(inlineScriptHashes("<script>let s=\"✍︎\"</script>")).toEqual([sha('let s="✍︎"')]);
  });

  it("adds the hashes to script-src and nowhere else, and the audit still accepts the policy", () => {
    const hashes = [sha(theme), sha(island)];
    const list = securityHeaders({ scriptHashes: hashes });
    const policy = list.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    const scriptSrc = policy.match(/script-src ([^;]+)/)?.[1] ?? "";
    expect(scriptSrc).toContain(`'${hashes[0]}' '${hashes[1]}'`);
    expect(policy.match(/sha256-/g)).toHaveLength(2);
    expect(headerProblems(asHeaders(list))).toEqual([]);
    expect(securityHeaders().find((h) => h.key === "Content-Security-Policy")?.value).not.toContain("sha256-");
  });
});

describe("permissions policy", () => {
  // Chromium (Playwright 1.65) logs "Unrecognized feature: 'browsing-topics'" as a console error on every page,
  // which fails every site's no-console-errors test. Only features current browsers recognise go in.
  it("lists only features current browsers recognise", () => {
    const policy = securityHeaders().find((h) => h.key === "Permissions-Policy").value;
    expect(policy).not.toContain("browsing-topics");
    expect(policy).toContain("camera=()");
  });

  // WebKit logs "This document is not cross-origin isolated" on every navigation between two pages that send any
  // Cross-Origin-Opener-Policy without COEP, and COEP can't be site-wide (it blocks ad iframes). Owner, 2026-11-27.
  it("sends no opener policy", () => {
    expect(securityHeaders().map((h) => h.key)).not.toContain("Cross-Origin-Opener-Policy");
  });
});
