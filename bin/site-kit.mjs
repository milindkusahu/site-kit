#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { distFor } from "./args.mjs";
import { headerOptions, loadConfig } from "./config.mjs";

const [command, ...rest] = process.argv.slice(2);
const kitFile = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
// import() needs a file:// URL: Node on Windows rejects a C: path.
const kitModule = (rel) => import(new URL(`../${rel}`, import.meta.url).href);

function asScript(rel) {
  process.argv = [process.argv[0] ?? "node", kitFile(rel), ...rest];
  return kitModule(rel);
}

const flagValue = (name) => rest[rest.indexOf(name) + 1] && rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined;

async function audit() {
  const { formatProblems, runAudit } = await kitModule("checks/audit/index.mjs");
  const base = rest.find((a) => !a.startsWith("--") && a !== flagValue("--dist"));
  if (!base) {
    process.stderr.write("Usage: site-kit audit <base-url> [--launch] [--held]\n  --launch  also fail on placeholders, missing ads.txt and agent readiness (Content Signals, Link header; markdown on the live site)\n  --dist <folder>  the build output whose files are read for held pages (default dist, or dist-held with --held: the second build never goes in dist, so it can't be deployed by mistake)\n  --held    audit the second build (SITE_KIT_HELD=include), which must contain every held page as noindex\n");
    return 1;
  }
  const { problems, pages } = await runAudit(base, { launch: rest.includes("--launch"), held: rest.includes("--held") ? "include" : undefined, dist: distFor(rest) });
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/audit.json", JSON.stringify({ base, pages, problems }, null, 2));
  if (problems.length > 0) {
    process.stdout.write(`Site audit: ${problems.length} problem(s) on ${pages} page(s)\n\n${formatProblems(problems)}\n`);
    return 1;
  }
  process.stdout.write(`Site audit: ${pages} page(s), no problems.\n`);
  return 0;
}

async function parity() {
  const kit = await kitModule("checks/parity/index.mjs");
  const usage = "Usage: site-kit parity [base-url] [--live]  compare the served build with the live site it replaces (default http://localhost:$VERIFY_PORT)\n       site-kit parity snapshot                read the old site and save docs/parity-snapshot.json\n       site-kit parity cutover                 may this commit replace the old site?";
  const unknown = rest.find((a) => a !== "--live" && a !== "snapshot" && a !== "cutover" && !/^https?:\/\//.test(a));
  if (unknown) throw new Error(`Unknown option ${unknown}. ${usage}`);
  const from = kit.movedFrom(process.cwd());
  if (!from) return process.stdout.write('Parity: this site replaces no live site (no "migration" in site-kit.config.json), so there is nothing to compare.\n') && 0;
  if (rest.includes("cutover")) {
    const problem = kit.cutoverProblem(process.cwd());
    process.stdout.write(`${problem ?? `Parity: this commit may replace ${from}.`}\n`);
    return problem ? 1 : 0;
  }
  if (rest.includes("snapshot")) {
    const { readOldSite, SNAPSHOT_FILE, writeSnapshot } = await kitModule("checks/parity/snapshot.mjs");
    process.stdout.write(`Old site: reading ${from}, logged out ...\n`);
    const snapshot = await readOldSite(from);
    writeSnapshot(process.cwd(), snapshot);
    process.stdout.write(`Old site: ${Object.keys(snapshot.pages).length} page(s) and ${Object.keys(snapshot.others).length} other address(es) saved in ${SNAPSHOT_FILE}. Commit it: the check still runs from it when the old site is gone.\n`);
    return 0;
  }
  const base = rest.find((a) => a.startsWith("http")) ?? `http://localhost:${process.env["VERIFY_PORT"] ?? 8787}`;
  const { problems, summary, notes } = await kit.runParity(base, { live: rest.includes("--live") });
  for (const note of notes) process.stdout.write(`${note}\n`);
  process.stdout.write(`Parity: ${summary}.\n`);
  if (problems.length === 0) return 0;
  process.stdout.write(`\n${kit.formatParity(problems)}\n\nFix each one, or accept it in docs/parity-accepted.json with the decision that allows it.\n`);
  return 1;
}

async function plan() {
  const { runPlanChecks } = await kitModule("checks/plan/index.mjs");
  const { problems, summary, ticked } = runPlanChecks(process.cwd());
  for (const line of summary) process.stdout.write(`${line}\n`);
  if (problems.length > 0) {
    process.stderr.write(`Plan check: ${problems.length} problem(s)\n${problems.map((p) => `  [${p.stage}] ${p.file}  ${p.message}`).join("\n")}\n`);
    return 1;
  }
  process.stdout.write(`Plan check: ${ticked.length} kickoff stage(s) ticked, all files complete.\n`);
  return 0;
}

async function held() {
  const files = await kitModule("checks/plan/held-files.mjs");
  const { createContext } = await kitModule("checks/plan/util.mjs");
  const { checkAdoptedPlan } = await kitModule("checks/plan/release-plan.mjs");
  const unknown = rest.filter((a) => a !== "--include" && a !== "--rebuild");
  if (unknown.length > 0) throw new Error(`Unknown option ${unknown[0]}. Usage: site-kit held [--include] [--rebuild]`);
  if (rest.includes("--rebuild") && process.env["CI"]) throw new Error("CI is set: `site-kit held --rebuild` is for a person who has read the pages it makes public, never for a build or a script.");
  const include = rest.includes("--include");
  const env = process.env["SITE_KIT_HELD"] === "include";
  if (env && !include) throw new Error("SITE_KIT_HELD=include is set, so this is the build with held pages. Run `site-kit held --include` for it, or unset SITE_KIT_HELD for the normal build: a normal build must never publish held pages.");
  if (include && !env) throw new Error("`site-kit held --include` is for the build with held pages. Run it with SITE_KIT_HELD=include.");
  const ctx = createContext(process.cwd());
  ctx.adopted = true;
  ctx.creating = true; // this command makes held.json when it is missing
  ctx.simulated = files.usingBatchPlan(); // `site-kit batches` runs builds on invented dates
  checkAdoptedPlan(ctx);
  if (ctx.problems.length > 0) throw new Error(`The release plan can't be trusted:\n${ctx.problems.map((p) => `  ${p.file}  ${p.message}`).join("\n")}`);
  if (rest.includes("--rebuild")) return rebuild(files);
  const list = files.writeHeldFile(process.cwd());
  process.stdout.write(`Held pages: ${list.length} written to src/lib/seo/held.json${list.length ? `: ${list.join(", ")}` : ""}.\n`);
  return 0;
}

function rebuild(files) {
  const { held, becomePublic } = files.rebuildHeldFile(process.cwd());
  process.stdout.write(`Held pages: ${held.length} written to src/lib/seo/held.json from the plan${held.length ? `: ${held.join(", ")}` : ""}.\n`);
  if (becomePublic === null) process.stdout.write("What was held before is unknown (no readable held.json, none in git), so which pages become public can't be listed. Compare the list above with the plan.\n");
  else process.stdout.write(`Pages that become public: ${becomePublic.length ? becomePublic.join(", ") : "none"}.\n`);
  return 0;
}

async function releases() {
  const [sub, origin] = rest;
  if (sub !== "init" || !origin?.startsWith("http")) throw new Error("Usage: site-kit releases init https://<domain>  (writes docs/releases.json: every address in the live sitemap is release 1)");
  const { RELEASES_FILE, readReleasePlan, writeHeldFile } = await kitModule("checks/plan/held-files.mjs");
  const { isNextSite } = await kitModule("checks/plan/util.mjs");
  if (isNextSite(process.cwd())) throw new Error("Held pages on a Next.js site are not supported yet (dynamicParams = false fails with cacheComponents, and notFound() answers 200 on a held address's first request). Adopt them on an Astro site.");
  if (readReleasePlan(process.cwd())) throw new Error("The site already has a release plan (docs/silo.json or docs/releases.json).");
  const urls = await sitemapUrls(origin);
  // Only this site's pages (the sitemap may list another host), written decoded and ending in a slash, whatever the site serves.
  const host = (u) => new URL(u).host.replace(/^www\./i, "").toLowerCase();
  const { addressKey } = await kitModule("checks/plan/util.mjs");
  const paths = [...new Set(urls.filter((u) => host(u) === host(origin)).map((u) => `${addressKey(new URL(u).pathname)}/`.replace(/^\/\/$/, "/")))].sort();
  if (paths.length === 0) throw new Error(`${origin}/sitemap.xml lists no pages, so there is nothing to call release 1.`);
  const today = new Date().toISOString().slice(0, 10);
  const plan = { releaseEvery: 7, releases: [{ n: 1, liveOn: today }], pages: paths.map((p) => ({ path: p, release: 1 })) };
  mkdirSync("docs", { recursive: true });
  writeFileSync(RELEASES_FILE, `${JSON.stringify(plan, null, 2)}\n`);
  writeHeldFile(process.cwd(), undefined, { shrink: false }); // a first adoption: nothing was held before
  process.stdout.write(`Release plan: ${plan.pages.length} live address(es) written to ${RELEASES_FILE} as release 1, and src/lib/seo/held.json (nothing held yet). Add each new page with its release.\n`);
  return 0;
}

async function batches() {
  const { runBatches } = await kitModule("checks/batches.mjs");
  const config = loadConfig().batches ?? {};
  const only = flagValue("--only");
  if (!config.build || !config.serve) throw new Error('Set "batches": { "build": "bun run build", "serve": "bun run preview -- --port {port}", "test": "bun run test" } in site-kit.config.json.');
  const results = await runBatches(process.cwd(), { ...config, only: only ? Number(only) : undefined });
  for (const r of results) process.stdout.write(`Release ${r.n} (${r.held} held when it is next to go): ${r.problems.length === 0 ? "build, audit and tests pass." : `${r.problems.length} problem(s)\n${r.problems.map((p) => `  ${p.rule} ${p.url}  ${p.message}`).join("\n")}`}\n`);
  if (results.length === 0) process.stdout.write("No later release is waiting.\n");
  return results.some((r) => r.problems.length > 0) ? 1 : 0;
}

async function deployCheck() {
  const { runDeployCheck } = await kitModule("checks/deploy/check.mjs");
  const usage = "Usage: site-kit deploy-check https://<domain> [--dist <folder>] [--first-deploy]  (in cf:deploy, after the build and before the deploy)";
  if (rest.includes("--help") || rest.includes("-h")) return process.stdout.write(`${usage}\n`) && 0;
  const at = rest.indexOf("--dist");
  const dist = at >= 0 ? rest[at + 1] : undefined;
  if (at >= 0 && (!dist || dist.startsWith("--"))) throw new Error("--dist needs a folder: --dist <folder> (the build that gets deployed).");
  const origins = rest.filter((a) => /^https?:\/\//.test(a) && URL.canParse(a));
  const others = rest.filter((a, i) => !origins.includes(a) && a !== "--first-deploy" && (at < 0 || (i !== at && i !== at + 1)));
  const option = others.find((a) => a.startsWith("--"));
  if (option) throw new Error(`Unknown option ${option}. ${usage}`);
  if (others.length > 0) throw new Error(`Write the site's address with https:// (got "${others[0]}"). ${usage}`);
  if (origins.length !== 1) throw new Error(origins.length > 1 ? `One site at a time (got ${origins.join(" and ")}). ${usage}` : usage);
  process.stdout.write(`Deploy check: reading ${new URL(origins[0]).origin} and the build ...\n`);
  const { problems, summary } = await runDeployCheck(origins[0], { dist, firstDeploy: rest.includes("--first-deploy") });
  if (problems.length > 0) {
    process.stderr.write(`Deploy refused: ${problems.length} problem(s). Nothing was deployed.\n${problems.map((p) => `  ${p}`).join("\n")}\n`);
    return 1;
  }
  process.stdout.write(`Deploy check: ${summary}.\n`);
  return 0;
}

async function deployRecord() {
  const usage = "Usage: site-kit deploy-record  (in cf:deploy, after the deploy; it takes no option)";
  if (rest.includes("--help") || rest.includes("-h")) return process.stdout.write(`${usage}\n`) && 0;
  if (rest.length > 0) throw new Error(`Unknown option ${rest[0]}. ${usage}`);
  const { recordDeploy } = await kitModule("checks/deploy/record.mjs");
  process.stdout.write(`${recordDeploy(process.cwd())}\n`);
  return 0;
}

async function secrets() {
  const { scanRepo } = await kitModule("checks/secrets.mjs");
  const findings = scanRepo(process.cwd());
  if (findings.length > 0) {
    process.stderr.write(`Possible secrets (${findings.length}). Move them to environment variables, rotate any real key, or add a deliberate fake to .secrets-allow:\n${findings.map((f) => `  ${f.file}:${f.line}  ${f.name}`).join("\n")}\n`);
    return 1;
  }
  process.stdout.write("Secrets: none found in tracked files.\n");
  return 0;
}

async function ciBudget() {
  const { scanWorkflows } = await kitModule("checks/ci-budget.mjs");
  const problems = scanWorkflows(process.cwd());
  if (problems.length > 0) {
    process.stderr.write(`CI budget (${problems.length}): GitHub Free caps Actions minutes and artifact storage across every private repo.\n${problems.map((p) => `  ${p.file}:${p.line}  ${p.message}`).join("\n")}\n`);
    return 1;
  }
  process.stdout.write("CI budget: workflows stay inside the free minutes and storage.\n");
  return 0;
}

async function headers() {
  const { headersFile, securityHeaders } = await kitModule("headers/security.mjs");
  const options = headerOptions(loadConfig());
  process.stdout.write(rest.includes("--file") ? headersFile(options) : `${JSON.stringify(securityHeaders(options), null, 2)}\n`);
  return 0;
}

function assets() {
  const script = kitFile("assets/images.mjs");
  if (process.versions["bun"]) return import(script).then(() => 0);
  // shell: true on Windows joins the args unquoted, and the path can contain spaces.
  const win = process.platform === "win32";
  const bun = spawnSync("bun", [win ? `"${script}"` : script, ...rest], { stdio: "inherit", windowsHide: true, shell: win });
  if (bun.error === undefined) return bun.status ?? 1;
  return spawnSync(process.execPath, [script, ...rest], { stdio: "inherit" }).status ?? 1;
}

async function markdown() {
  const { writeMarkdownTwins } = await kitModule("assets/markdown.mjs");
  const options = loadConfig().markdown ?? {};
  const dir = rest.find((a) => !a.startsWith("--")) ?? options.dir ?? "dist";
  const written = writeMarkdownTwins(dir, options);
  process.stdout.write(`Markdown copies: ${written.length} written next to the HTML pages in ${dir}.\n`);
  return 0;
}

async function redirects() {
  const { writeRedirects } = await kitModule("assets/redirects.mjs");
  const options = loadConfig().redirects ?? {};
  const dir = rest.find((a) => !a.startsWith("--")) ?? options.dir ?? "dist";
  const { file, generated, kept } = writeRedirects(dir, options);
  process.stdout.write(`Redirects: ${generated.length} trailing-slash rule(s) written to ${file}${kept ? `, after ${kept} of the project's own` : ""}.
`);
  return 0;
}

async function sitemapImages() {
  const { writeSitemapImages } = await kitModule("assets/sitemap-images.mjs");
  const dir = rest.find((a) => !a.startsWith("--")) ?? "dist";
  const { files, added } = writeSitemapImages(dir);
  process.stdout.write(`Sitemap images: ${added} image(s) added in ${files.length} sitemap file(s) in ${dir}.\n`);
  return 0;
}

async function og() {
  const { renderCards } = await kitModule("assets/og.mjs");
  const options = loadConfig().og;
  if (!options?.layout) throw new Error('Set "og": { "layout": "<path to the card layout module>" } in site-kit.config.json. The module exports cards (one per page, each with a slug) and html(card).');
  const layoutFile = path.resolve(options.layout);
  const outDir = path.resolve(options.dir ?? "public/og");
  const layout = await import(pathToFileURL(layoutFile).href);
  const slugs = await renderCards({ layout, layoutDir: path.dirname(layoutFile), outDir });
  process.stdout.write(`OG cards: ${slugs.length} written to ${path.relative(process.cwd(), outDir) || "."}, sources next to ${options.layout}.\n`);
  return 0;
}

async function sitemapUrls(origin) {
  const { loadSitemap } = await kitModule("checks/audit/technical.mjs");
  const problems = [];
  const urls = await loadSitemap({ base: origin, fail: (_rule, where, message) => problems.push(`${where}: ${message}`) });
  if (problems.length > 0) throw new Error(problems.join("\n"));
  return urls;
}

async function indexnowPing(kit, key) {
  const origin = rest.slice(1).find((a) => !a.startsWith("--"));
  if (!origin?.startsWith("https://")) throw new Error("Usage: site-kit indexnow ping https://<domain> [--dry-run]");
  const bodies = kit.submissionBodies({ origin, key, urls: await sitemapUrls(origin) });
  const count = bodies.reduce((n, b) => n + b.urlList.length, 0);
  if (rest.includes("--dry-run")) {
    process.stdout.write(`IndexNow dry run: ${count} URL(s) from ${origin}/sitemap.xml in ${bodies.length} request(s), key file ${bodies[0]?.keyLocation ?? "none"}.\n`);
    return 0;
  }
  const keyProblem = await kit.liveKeyProblem({ origin, key });
  if (keyProblem) throw new Error(keyProblem);
  let failed = 0;
  for (const body of bodies) {
    const result = await kit.submit(body);
    process.stdout.write(`IndexNow: ${result.count} URL(s) -> ${result.status} ${result.message}\n`);
    if (!result.ok) failed += 1;
  }
  return failed > 0 || bodies.length === 0 ? 1 : 0;
}

async function indexnow() {
  const kit = await kitModule("assets/indexnow.mjs");
  const key = kit.checkKey(loadConfig().indexnow?.key);
  if (rest[0] === "ping") return indexnowPing(kit, key);
  if (rest[0] !== "key") throw new Error("Usage: site-kit indexnow key [dir] | ping https://<domain> [--dry-run]");
  const file = kit.writeKeyFile(rest[1] ?? "dist", key);
  process.stdout.write(`IndexNow key file written: ${file}\n`);
  return 0;
}

const COMMANDS = {
  rules: { run: () => asScript("checks/rules.mjs").then(() => process.exitCode ?? 0), help: "project rules: em dashes, colour and type tokens, banned classes, chrome headings, paragraph length" },
  plan: { run: plan, help: "kickoff files: research, silo, briefs, design references and decisions" },
  deps: { run: () => asScript("checks/deps.mjs").then(() => process.exitCode ?? 0), help: "dependency-cruiser with the project's .dependency-cruiser.cjs (Astro files included)" },
  secrets: { run: secrets, help: "scan tracked files for keys, tokens and private keys" },
  "ci-budget": { run: ciBudget, help: "GitHub workflows: no browsers or matrix on push, paths-ignore, artifacts only on failure and kept 7 days at most" },
  audit: { run: audit, help: "<base-url> [--launch]  crawl a running build: technical, on-page, content, security headers" },
  held: { run: held, help: "write src/lib/seo/held.json: the paths whose release has no liveOn yet (from docs/silo.json or docs/releases.json). Run before every build" },
  releases: { run: releases, help: "init https://<domain>  make docs/releases.json for a site with no silo.json: every live address is release 1" },
  "deploy-check": { run: deployCheck, help: "https://<domain> [--dist <folder>] [--first-deploy]  in cf:deploy after the build: refuse a deploy that adds more than a batch or an unplanned or held page, drops a live address, or lacks a live Analytics or verification code" },
  "deploy-record": { run: deployRecord, help: "in cf:deploy after the deploy: write and push the git tag live, on the commit deploy-check passed, with the Cloudflare version that is live" },
  batches: { run: batches, help: "[--only N]  for each later release, build the site as it will be that day, then audit it and run the unit tests (batches in site-kit.config.json)" },
  parity: { run: parity, help: "[base-url] [--live] | snapshot | cutover  on a site that replaces a live one: every old address, title, schema type and date against the build" },
  cwv: { run: () => asScript("checks/cwv.mjs").then(() => process.exitCode ?? 0), help: "<base-url> [/path ...]  Lighthouse median of 3, mobile and desktop budgets" },
  words: { run: () => asScript("checks/words.mjs").then(() => process.exitCode ?? 0), help: "[--own] <url> [url ...]  render each competitor page and count its copy the way content/tool-length does (for a brief's wordCount); --own reads a page of the site itself as the audit does" },
  ui: { run: () => asScript("checks/ui.mjs").then(() => process.exitCode ?? 0), help: "<url> [actions]  screenshot a page at phone and desktop widths" },
  assets: { run: assets, help: "icons, favicon, OG card, public/sw.js and the headers file from site-kit.config.json" },
  og: { run: og, help: "one 1200 x 630 share card per page from the site's designed layout (og.layout in site-kit.config.json) into public/og/<slug>.png" },
  markdown: { run: markdown, help: "[dir]  after the build, write a markdown copy of every page for site-kit's Worker to serve to agents" },
  redirects: { run: redirects, help: "[dir]  after the build, 301 each page without its trailing slash, and its index.html, in <dir>/_redirects" },
  "sitemap-images": { run: sitemapImages, help: "[dir]  after the build, add each page's content images to its sitemap.xml entry as image:image" },
  indexnow: { run: indexnow, help: "key [dir] | ping https://<domain> [--dry-run]  write the key file after the build; ping IndexNow with the live sitemap's URLs" },
  headers: { run: headers, help: "[--file]  print the security headers this project ships" },
};

function usage() {
  const version = JSON.parse(readFileSync(kitFile("package.json"), "utf8")).version;
  const lines = Object.entries(COMMANDS).map(([name, c]) => `  ${name.padEnd(14)} ${c.help}`);
  process.stdout.write(`site-kit ${version}\n\nUsage: site-kit <command> [args]\n\n${lines.join("\n")}\n`);
}

const entry = command ? Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined : undefined;
if (!entry) {
  usage();
  process.exit(command && command !== "help" && command !== "--help" ? 1 : 0);
}
try {
  process.exitCode = await entry.run();
} catch (error) {
  process.stderr.write(`site-kit ${command}: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
