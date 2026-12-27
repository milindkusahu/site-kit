// A site folder as a deploy sees it: a git repo with a pushed commit and a build in dist, and a "live site" on a local port.
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { noteChecked } from "../checks/deploy/git.mjs";
import { tmp } from "./tmp.mjs";

// The developer's own git settings (signing, hooks, a default branch name) stay out of the tests.
export const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };

export const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

export function write(dir, files) {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), typeof body === "string" ? body : JSON.stringify(body, null, 2));
  }
}

export const urlset = (origin, paths) => `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((p) => `<url><loc>${origin}${p}</loc></url>`).join("")}</urlset>`;
export const page = (head = "") => `<!doctype html><html lang="en"><head><title>t</title>${head}</head><body><main>x</main></body></html>`;

/** dist files for these paths: a sitemap and one index.html per page. */
export function build(paths, { head = "", origin = "https://example.com" } = {}) {
  const files = { "dist/sitemap.xml": urlset(origin, paths) };
  for (const p of paths) files[`dist${p}index.html`] = page(head);
  return files;
}

/** The real thing: seven git commands, about a second on a busy machine. */
function pushedSite(files) {
  const dir = tmp("deploy-site-");
  const remote = tmp("deploy-remote-");
  git(remote, "init", "--bare", "-b", "main");
  git(dir, "init", "-b", "main");
  write(dir, { ".gitignore": "dist\nnode_modules\n", "package.json": { name: "site" }, ...files });
  git(dir, "add", "-A");
  git(dir, "commit", "-m", "site");
  git(dir, "remote", "add", "origin", remote);
  git(dir, "push", "-u", "origin", "main");
  return { dir, remote };
}

const originals = new Map();

/** A copy of the pushed site with these files. The original is made once per test file and never handed out, so no test sees another's changes. */
function copiedSite(files) {
  const key = JSON.stringify(files);
  if (!originals.has(key)) originals.set(key, pushedSite(files));
  const original = originals.get(key);
  const dir = tmp("deploy-site-");
  const remote = tmp("deploy-remote-");
  cpSync(original.dir, dir, { recursive: true });
  cpSync(original.remote, remote, { recursive: true });
  const config = path.join(dir, ".git", "config");
  const text = readFileSync(config, "utf8");
  // Git writes a Windows path with doubled backslashes.
  const written = (p) => p.replaceAll("\\", "\\\\");
  if (!text.includes(written(original.remote))) throw new Error("the copied site's origin isn't in its git config");
  writeFileSync(config, text.replace(written(original.remote), () => written(remote)));
  return { dir, remote };
}

/** A committed and pushed site: `files` are committed, `built` (dist, node_modules) is git-ignored. Returns { dir, remote }. */
export function site(files = {}, built = {}, { checked = false } = {}) {
  const { dir, remote } = copiedSite(files);
  write(dir, built);
  // As after `site-kit deploy-check` passed for this commit, a minute before the deploy.
  if (checked) noteChecked(dir, new Date(Date.now() - 60_000));
  return { dir, remote };
}

/** node_modules/.bin/wrangler (and wrangler.cmd, which Windows runs) that prints `output` (an object is printed as JSON) and exits with `status`. */
export function fakeWrangler(dir, output, status = 0) {
  const file = path.join(dir, "node_modules", ".bin", "wrangler");
  const text = typeof output === "string" ? output : JSON.stringify(output);
  write(dir, { "node_modules/.bin/wrangler": `#!/usr/bin/env node\nif (process.argv.slice(2).join(" ") !== "deployments status --json") { console.error("unexpected: " + process.argv.slice(2).join(" ")); process.exit(9); }\nprocess.stdout.write(${JSON.stringify(text)});\nprocess.exit(${status});\n` });
  chmodSync(file, 0o755);
  if (process.platform === "win32") writeFileSync(`${file}.cmd`, `@"${process.execPath}" "%~dp0wrangler" %*\r\n`);
}

const servers = [];

/** A live site: routes maps a path to a body (200), or to { status, location, body, type }. Anything else is a 404. */
export async function live(routes) {
  const server = createServer((req, res) => {
    const route = routes[req.url ?? "/"];
    if (route === undefined) return res.writeHead(404, { "content-type": "text/html" }).end("not found");
    const { status = 200, location, body = "", type } = typeof route === "string" ? { body: route } : route;
    const guessed = body.startsWith("<?xml") ? "application/xml" : "text/html";
    return res.writeHead(status, { "content-type": type ?? guessed, ...(location ? { location } : {}) }).end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

/** A live site whose sitemap lists these paths. `routes(origin)` adds or replaces answers. */
export async function liveSite(paths, { head = "", routes = () => ({}) } = {}) {
  const table = {};
  const origin = await live(table);
  Object.assign(table, { "/sitemap.xml": urlset(origin, paths), "/": page(head) }, routes(origin));
  return origin;
}

export async function closeServers() {
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
}
