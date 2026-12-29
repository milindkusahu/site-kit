# site-kit

The code every Next.js and Astro site of mine shares, kept in one place. Fix a bug or tighten a check here, tag a release, and every project picks it up on its next sweep.

## What's in it

| Part | Import or command | What it does |
| --- | --- | --- |
| SEO core | `@milindkusahu/site-kit/seo/create-seo` | `createSeo(SITE, SITE_PAGES)` gives titles, metadata, canonicals, breadcrumbs, the JSON-LD graph, sitemap, robots, llms.txt, manifest and registry checks |
| SEO pieces | `@milindkusahu/site-kit/seo/{url,ads,share,types,…}` | Smaller helpers when you only need one |
| Security headers | `@milindkusahu/site-kit/headers` | CSP, HSTS, nosniff, referrer and permissions policy (no COOP: WebKit warns on every navigation without COEP, 1.9.1; the audit accepts COEP only on pages that hold the tool, `[data-tool]`, 3.15.0). Ads and analytics open only what they need |
| ESLint | `@milindkusahu/site-kit/eslint/shared` | The no-comments, no-barrel and boundaries rules, timer bans, banned UI libraries, complexity limits |
| Image input | `@milindkusahu/site-kit/image/{open,heic,header,formats,problems,zip,download,batch}` | Open a picked file upright, HEIC fallback, refuse huge files from the header, reader-friendly errors, ZIP writer, download, one-at-a-time batch runner (see below) |
| Playwright | `@milindkusahu/site-kit/playwright/{steps,homepage,fixtures,layout,gestures,files,touch}` | Feature steps, the above-the-fold and no-ad-near-the-tool tests, `playwright/layout` (1.24.0+: `unevenSiblings(page, { tolerance })`, below), `playwright/gestures` (1.35.0+: `swipe(page, from, by)`; 1.45.0+: `pinch` and `androidBack`, below), `playwright/files` (1.45.0+: what a download really holds, below), `playwright/touch` (3.2.0+: `touchTargets(page)`, thumb-sized controls at 360 x 663, below), and a `test` that answers every GA4 hit with a 204 so test runs never reach Google Analytics (`GA_HIT`, `answerHit` for a test that inspects hits itself) |
| Audit | `@milindkusahu/site-kit/audit` | The crawler behind `site-kit audit` |
| Markdown Worker | `dist/agent/worker.js`, `site-kit markdown` | Serves a Markdown copy of each page to agents that ask for it (see below) |
| CLI | `site-kit <command>` | `rules`, `plan`, `deps`, `secrets`, `ci-budget`, `audit`, `parity`, `cwv`, `ui`, `words`, `assets`, `og`, `markdown`, `redirects`, `indexnow`, `headers`, `deploy-check`, `deploy-record` |

Run `bunx site-kit` in a project for the full command list.

## Using it in a project

```json
"dependencies": { "@milindkusahu/site-kit": "github:milindkusahu/site-kit#v1.0.0" }
```

Each project has a `site-kit.config.json` at its root:

```json
{
  "siteFile": "src/lib/site.ts",
  "tokensFile": "src/styles/tokens.css",
  "sourceDirs": ["src", "content"],
  "contentDirs": ["content", "src/content"],
  "chromeDirs": ["src/components/layout"],
  "headersFile": "public/_headers",
  "analytics": false,
  "spacingScale": true
}
```

Chrome headings (1.26.2+): `site-kit audit` rule `onpage/chrome-heading` checks the site's own header and footer and every `nav`. A `<header>` or `<footer>` inside `main`, `article`, `section` or `aside` belongs to that content (a page intro holding the `h1`, an article byline) and may hold a heading. Before 1.26.2 it failed every page whose intro was a `<header>`.

Dates in the schema (3.14.0+): `utcOffset: "+05:30"` in the `SiteConfig` gives `datePublished` and `dateModified` a time and that offset (`2026-11-26T00:00:00+05:30`), so Google's Rich Results Test stops warning about a missing time zone. Without it they stay `YYYY-MM-DD`. A moved site whose old pages gave bare dates leaves it out: `site-kit parity` compares them as written.

JSON-LD merge (1.36.0+): `seo.graph(path, { merge })` shallow-merges a site's own properties into the graph's `organization`, `website`, `author`, `page` and `article` nodes, overriding a kit value in place (`page: { "@type": "ProfilePage" }`). Use it for what the kit's nodes leave out (`citation`, `lastReviewed`, a BlogPosting's `datePublished`) instead of a second node with the same `@id`. Without `merge` the graph is byte-identical to before.

Dependency graph (1.26.1+): `site-kit deps` cruises every folder in `sourceDirs` that exists, not only `src`, so a project that keeps `components/` or `lib/` at the root (adopted sites) resolves its `@/...` imports and has those folders checked too. On an Astro site (1.38.1+) every other top-level folder, such as an app's `mobile/`, is linked into the shadow copy, so an import into a folder that isn't cruised still resolves, and reported paths are relative to the project.

Several token files (1.32.0+): `tokensFile` may be a list. Every listed file may hold literal colours, weights, radii and shadows, and a `--color-*` token defined in any of them counts as defined. Use it when the palette is generated into its own file (a pasted Subframe theme and its generated output) beside the app's semantic tokens.

UI component folders (1.32.0+): `uiDirs` (default `[]`) lists folders whose files skip only the inline-class count (`maxInlineClasses`), for regenerable component libraries such as `components/ui` from shadcn, whose variant maps are long class lists by design. Colours, tokens, banned classes and every other rule still apply there.

Vendored folders (1.21.0+): `ignoreDirs` (default `[]`) lists folders inside `sourceDirs` that `site-kit rules` skips, such as a third-party engine copied into `src/lib/engine` that the project never edits. Use it only for code that has its own tests and is never changed in the project. `site-kit secrets` still scans these folders, and the project's ESLint config should ignore the same folders.

Paragraph limits (1.12.0+): `maxParagraphWords` (default 30) and `maxLedeWords` (55) apply to Markdown in `contentDirs` (`site-kit rules`) and to every indexable page `site-kit audit` crawls; `maxAnswerWords` (60) is read by the audit only. In the audit, the first paragraph of the main content and any `p.lede` are ledes, and paragraphs inside `<details>` or an element with `data-answer` (FAQ and featured-snippet answers) are answers. The first paragraph on a `home` or `tool` page is the hero tagline, which stays at 25 words. Before 1.12.0 the audit ignored the config and used 30 for everything after the first paragraph.

Keys and hidden twins (1.39.0+): `content/em-dash` reads the page copy without `<code>` and `<kbd>`, so a key you type (a dingbat font's `—` key in a chart) isn't punctuation; an em dash in the prose around it still fails. `onpage/img-alt` accepts an empty alt on an image that is `aria-hidden="true"` or inside such an element (the dark-theme twin of a described picture), as it already did for `role="presentation"`. A missing alt, width or height still fails on every image.

Canonicals on noindex pages (1.29.1+): `tech/canonical` still needs an absolute https canonical with no query on every page, but a page whose robots meta says `noindex` may point it at another page (pagination page 2 and later canonicalising to page 1). An indexable page must canonicalise to itself.

Core Web Vitals (1.40.1+): `site-kit cwv` fails a run Lighthouse could not measure (its runtime error, such as a 404, or no first paint) and prints why. Before 1.40.1 a missing number read as 0 and such a run passed every budget, so a wrong path or a down server looked like a perfect score.

SERP semantics (1.40.0+): a brief may carry a `semantics` block, written by the workflow plugin's `serp-semantics.mjs` from what 3 of the top 5 results share: `terms`, `entities`, `headings` and `blocks`. `site-kit audit` fails the page for each one it drops: a term or entity missing from the main content (`content/serp-term`, `content/serp-entity`, matched as whole words, plurals included, nav and footer ignored), a shared section no h2 or h3 covers (`content/serp-heading`, 60% of its words), and a missing block kind (`content/serp-block`). Block kinds live in `@milindkusahu/site-kit/blocks` (`faq`, `steps`, `comparison`, `examples`, `definition`, `table`, `video`, `tabs`), one definition for the workflow script that counts them on competitors and the audit that finds them on ours. A difference passes only with Milind's OK in `docs/research/serp-decisions.json`, keyed by page path and `semantics.<term|entity|heading|block>.<item>`.

AI answers and the winners' keywords (1.41.0+): a brief's `aiInputs` block (the workflow plugin's `brief-inputs.mjs`) holds the fan-out questions AI answers asked and the keywords the top pages also rank for. `bun run audit` fails a page for each fan-out question (`content/ai-fanout`) and each of the 10 highest-volume ranked keywords on the page's own topic (`content/ai-keyword`) that it neither covers (an h2 or h3, or every topic word in its main content) nor links to the silo page that owns it. Qualifiers (best, free, online, how, copy, paste) are ignored, ig, insta and fb read as Instagram and Facebook, and keywords holding a competitor's brand (the first label of any domain in the briefs) are skipped. Milind's OK goes in `docs/research/serp-decisions.json` as `ai.fanOut.<query>` or `ai.keyword.<keyword>`, under the page's path or under `"*"` for the whole site, which now also applies to the semantics keys.

Title and description lengths (1.13.0+): `minTitleChars` (15), `maxTitleChars` (55), `minDescriptionChars` (70) and `maxDescriptionChars` (150) set the range `site-kit audit` enforces in `onpage/title` and `onpage/description`. The messages show the configured range.

Sitemap indexes (1.13.0+): when `/sitemap.xml` is a `<sitemapindex>`, `site-kit audit` fetches each child sitemap from the audit base URL (the same path as the `<loc>`, since the locs carry the production origin), collects the page URLs from all of them and removes duplicates. One level of nesting is read. A child that doesn't return 200 is reported as `tech/sitemap`, naming that child.

Frames (1.38.0+): `frame-src` is `'none'` unless ads are on. A page that embeds a player names its origins: `"frames": ["https://www.youtube-nocookie.com"]` in `site-kit.config.json`, or `securityHeaders({ frames })`. Each entry must be an https origin; anything else (`*`, `http:`, a path) throws.

Ad above the tool (3.10.0+): `site-kit audit` fails an ad that comes before the tool (`ads/placement`). `"adAboveTool": true` in `site-kit.config.json` allows it for one site. It earns more and pushes the tool down, so it is off by default and only Milind turns it on, site by site (2026-12-27: "not for every site only when i need it"). An ad inside the tool, and one that reserves no height, still fail.

Script hashes (1.31.0+): a static site with no per-request nonce can make its CSP strict with `securityHeaders({ scriptHashes })`. `inlineScriptHashes(html)` from `@milindkusahu/site-kit/headers` returns the `sha256-...` of every inline executable script in a page (not `src=` scripts, JSON-LD, JSON or speculation rules). It loads `node:crypto` only when called (1.32.1+; 1.31.0 and 1.32.0 imported it at the top, which stops a Worker that imports `headers` from starting). Collect them from every built page after the build and write the headers file from them, so a changed inline script changes its hash on the next build. Browsers that read a hash ignore `'unsafe-inline'`, which stays only for very old ones. An inline event handler attribute (`onload="..."`) is not covered and is blocked.

`headersFile` is for Astro on Cloudflare. Next.js projects leave it out and call `securityHeaders()` from `next.config.ts`.

Comments (1.39.1+): `site-kit rules` reads code comments as developer notes, not copy. The em dash, chrome-heading and `overscroll-behavior` checks skip `/* */`, `//` (after a boundary, so `https://` in JSX text stays checked) and `<!-- -->` comments, while strings, template literals and JSX are still checked. The chrome-heading check also skips test files, whose fixtures hold heading tags on purpose.

Fluid sizes (1.37.0+): a `font-size`, `font-weight`, `border-radius` or `box-shadow` written as `min()`, `max()` or `clamp()` passes `site-kit rules` when every fixed length in it is a token, so `clamp(var(--text-lg), 4cqw, var(--text-4xl))` is fine and `clamp(3rem, 4cqw, 11rem)` still fails. Fluid units (`cqw`, `vw` and the like) and unitless numbers are allowed; a length in a `var()` fallback counts as literal.

`spacingScale` (1.6.0+, off by default) makes `site-kit rules` fail any literal `margin`, `padding` or `gap` length in CSS and Astro files, the tokens file included (1.11.0+: before that a site whose styles all lived in the tokens file passed unchecked; defining `--space-*` and other custom properties there is fine). Spacing uses `var(--space-N)` from the tokens file; `0`, `auto`, percentages and 1 or 2 px hairlines are allowed. Each `--space-` token used must be defined in the tokens file.

`icon` and `icon16` (1.25.0+, optional): paths to the site's own mark as SVG, such as `"icon": "src/assets/brand/mark.svg"`. `site-kit assets` then draws `favicon.svg`, every PNG icon and the share card's logo from it instead of the name's initial, and pads the maskable icon with `themeColor`. `icon16` is a separate pixel-snapped cut for `icons/favicon-16.png` (new in 1.25.0 for every site); without it the 16 px icon comes from `icon`. The share card is one flat `backgroundColor`, with no gradient.

`iconApp` (3.1.0+ and 2.1.0, optional): path to a full-bleed square SVG for the icons a phone or an installed app shows: `apple-touch-icon.png`, `icon-192.png`, `icon-512.png` and `icon-maskable-512.png` (drawn without padding, so keep the mark inside the middle 80 %). The favicons stay drawn from `icon`. Without it those icons come from `icon` too, and iOS paints a transparent touch icon on black.

Favicons (1.26.0+): `site-kit assets` also writes `public/favicon.ico` (16, 32 and 48 px, the 16 px from `icon16` when given) and `icons/favicon-96.png`. Link both in the page head, next to the 16 and 32 px PNGs, with `<link rel="icon" href="/icons/favicon-96.png" sizes="96x96" type="image/png">`, and add `<meta name="apple-mobile-web-app-title" content="<site name>">`. `favicon.ico` needs no link: browsers and crawlers request it by path. `bun run audit` fails a page without the 96 px link or the app title (`tech/favicon`), and a site whose `/favicon.ico` isn't an image.

Brand images (1.43.0+): the tab icon and the share card are designed, never the kit's placeholders.

- `favicon.svg` now holds both cuts when `icon16` is set: the full mark, and the 16 px cut behind an `@media (max-width:24px)` query inside the SVG, which Chrome evaluates at the size it draws the icon. Browsers pick the SVG over every PNG, so link it in the head: `<link rel="icon" href="/favicon.svg" type="image/svg+xml">`.
- `ogCard` (optional): path to the site's designed 1200 x 630 SVG share card, rendered to `public/og/default.png`. Without it the kit writes its text-only placeholder card, tagged as generic.
- Per page: pass `ogImage` to `buildRouteMetadata` with each page's own card, rendered by `site-kit og` (1.47.0+, below) from the designed template with that page's real content.
- A page's own share card goes in its `SITE_PAGES` entry as `ogImage` (a site path, 1.44.0+). `buildRouteMetadata` uses it for `og:image` and `twitter:image`, and the schema's Article and WebApplication images follow it. `options.ogImage` still wins, and pages without one fall back to `/og/default.png`.
- `bun run audit` fails: a page without the SVG favicon link (`tech/favicon`) or any of `og:title`, `og:description`, `og:url`, `og:image`, `og:image:alt`, `og:image:width`, `og:image:height`, `og:logo` (`brand/og-tags`); a `/favicon.svg` that isn't served as `image/svg+xml`; and a share image that isn't a 1200 x 630 image (`brand/og-image`). With `--launch` (1.43.1+; Step 1 and every deploy run it) it also fails the kit's placeholder initial (`brand/generic-icon`), its placeholder card (`brand/og-generic`) and one card shared by two or more indexable pages (`brand/og-shared`), the same way it fails `[Replace:` text. `og:logo` isn't in the Open Graph spec, but common validators flag a page without it; point it at the 512 px icon.

A site in another language (3.7.0+): the audit's text rules (`content/question`, `content/serp-heading`, `content/serp-block`, `content/ai-fanout`, `content/ai-keyword`, `onpage/near-duplicate-title`) read each page with the word lists of its `<html lang>`, beside the English ones. Indonesian (`id`) has lists in `checks/audit/language.mjs`; add a language there, with tests in `test/audit-language.test.mjs`, before building a site whose main language it is.

Service worker: `site-kit assets` writes `public/sw.js` (also exported as `@milindkusahu/site-kit/sw.js`, so a build can serve it straight from the kit). Register it after `load`. It caches `/offline/` on install, answers pages network first (the last good copy, then `/offline/`, when the network fails or the origin returns a 5xx), keeping each page under its path without the query (1.40.3+: a share link's `?text=` never lands in the cache), and answers scripts, styles, fonts and images from the cache while refreshing them in the background (1.40.2+; before that a file rebuilt at the same URL, such as `/images/feature.webp`, was never refreshed). Serve `/sw.js` with `Cache-Control: no-store`. A site with an offline page per language registers `/sw.js?languages=de,ar` (3.11.0+): the worker keeps `/de/offline/` once a visitor opens a German page and shows it in place of `/offline/`. A visitor without a line who picks a language never opened before gets the offline page of the language they came from (3.11.1+). Without the list nothing changes. The first page of a first visit loads before the worker controls it, so it isn't saved unless the page asks (3.12.0+): when `navigator.serviceWorker.controller` is empty, register the worker, then post `"save-page"` to it (`navigator.serviceWorker.ready.then((worker) => worker.active.postMessage("save-page"))`). The worker stores the page's own files first, with the scripts those scripts import (3.12.1+), and the page last, under its path without the query.

A `docs/design/references.json` with `"version": 2` adds the craft rules to `site-kit plan`: 6+ references not marked `competitor: true`, 2+ from a curated gallery (`source: "gallery"`), a `craft` note on each for `type`, `spacing` and `icons`, and a `measured` file for live ones. Once design directions are ticked, `docs/design/critique.json` must score each direction 4+ on type, spacing, clutter, icons, hierarchy and originality, with a passing design audit.

The macro layer (1.42.0+). A `docs/silo.json` with `"version": 2` must say what the site is for before what it holds:

- `sourceContext` names the `purpose`, how it `earns`, the `centralEntity` every page relates to, the `centralIntent`, and the entity's `attributes`, each `core` or `outer`.
- Every page has a `section` (`core` or `outer`) and a `release` (1, 2, ...). Trust pages default to outer and ship in release 1, the homepage is core, and no core content page ships after an outer one, except template variants, which extend a core tool. In version 2, each release after the first has at most 6 content pages (outer pages or template variants), a page's `translations` (paths) counting too.
- Each brief lists `attributes` as `{ "name", "value", "source" }`, where the source is a URL or a file in the repo. Core content pages need 3 and outer ones need 1.
- An outer brief links to at least one core page.
- `templates` (like `compress png to {N}kb`) make a page only from a variant with search volume or a competitor URL. A template makes at most 6 pages unless `approved: { "max", "on", "by" }` records Milind's OK.
- Each variant page's brief has its own `variantData` (value, results file, chart, 12+ words of notes). Sibling variants can't share results, a chart or more than half their questions.

A silo without `version` is only checked on the macro fields it has. From 3.5.0 a page of release n > 1 is built early and held (see Held pages); `site-kit plan` fails a `releases` entry whose `liveOn` is less than `releaseEvery` days (7 by default) after release n-1 went live.

`site-kit plan` fails a brief with a competitor of 0 words (1.18.0+): that page was never read, so it can't count towards the three or the median.

`site-kit plan` fails a research JSON under `research/` or `docs/research/` whose `seeds` match no keyword in `docs/research/inventory.json` (1.19.0+): it is another site's research copied in. A seed matches when all its words are in one inventory keyword.

`SITE.author.profilePath` (1.20.0+), such as `"/authors/jane-doe/"`, points the Person node's `url` at the author's own page. Without it the url stays `/about/`, and the `@id` is always `/about/#author`.

The headers include `Link: </llms.txt>; rel="describedby", </sitemap.xml>; rel="sitemap"` on every path, so the site must serve both files (a Next.js site needs its own `/llms.txt` route, e.g. from `seo.llmsTxt()`). A site that doesn't sets `"agentLinks": false` in `site-kit.config.json`, or passes `{ agentLinks: false }` to `securityHeaders()`.

`SITE.whenToUse` (1.14.0+), a list of short jobs the site is right for, adds a "When to use" section to `llms.txt` above the page list. `SITE.agentNotes` (1.29.0+) adds a "Notes for agents" list after it (no API, link to a page instead). The manifest has `"id": "/"`.

### Image input (1.8.0+)

Browser-only, one subpath per piece, so a page ships only what it imports.

```ts
import { openImage } from "@milindkusahu/site-kit/image/open";
import { problemCopy } from "@milindkusahu/site-kit/image/problems";
import { createHeicDecoder } from "@milindkusahu/site-kit/image/heic"; // only if the site opens HEIC

const heic = createHeicDecoder();
const result = await openImage(file, { maxPixels: 100_000_000, heic });
if (result.kind === "opened") use(result.bitmap); // upright, EXIF orientation applied
else show(problemCopy(result, { accepted: "JPG, PNG, WebP or HEIC" })); // { title, line, short }
```

- `open`: `openImage` reads the first megabyte, refuses non-images and anything over `maxPixels` from the header (JPEG, PNG, WebP, GIF, BMP, HEIC and AVIF `ispe`) before decoding, decodes with `imageOrientation: "from-image"`, falls back to the HEIC decoder, and returns `{ kind: "opened", bitmap, size, format, orientation, reducedFrom }` or an `OpenProblem` (`unreadable`, `not-image`, `unsupported`, `too-large`, `damaged`, `decoder-not-loaded`, `out-of-memory`). `reducedFrom` is set when Android Chrome decoded a big JPEG smaller than it is. `decodeAgain` re-decodes for the full-size render; `holdFiles` copies picked files on Android, where their handles go stale.
- `heic`: libheif, loaded only when a HEIC file needs it. Add `"libheif-js": "1.23.5"` to the site's dependencies (an optional peer, LGPL-3.0, about 1.9 MB) and `"wasm": true` to `site-kit.config.json`, which adds `'wasm-unsafe-eval'` to the CSP. It retries once on a fresh instance and drops a heap over 256 MB.
- `zip`: store-only writer (`zipBlob`, `zipStore`, `zipFrame`), streamed CRC-32, `uniqueNames` (`a-2.jpg`, or `"paren"` for `a (2).jpg`), `archiveGroups` and `archiveFileName` for runs over 2 GB. It throws rather than write past ZIP's 32-bit limits.
- `download`: `downloadBlob(blob, name)` keeps the object URL until the next download or `pagehide`; `cleanStem` makes typed names safe.
- `batch`: `createBatch({ process })` runs files one at a time with `add`, `start`, `stop`, `retry`, `remove`, `clear`, `subscribe`, `snapshot` and `idle`. Stop aborts the running file's signal and moves on without waiting for it. `batchProgress` gives the counts, percent and a time-left estimate from the run's own timings.

### Changelog grouping (1.7.0+)

`groupByMonth(CHANGELOG)` from `@milindkusahu/site-kit/seo/changelog` gives months newest first (`id` like `2026-11`, `month`, `year`, `entries`), and `groupByYear(months)` nests them under years. Entries only need a `date` in `YYYY-MM-DD`; any other date throws at build time. The month name locale defaults to `en-GB`.

### Languages and sitemap images (1.27.0+)

A page in more than one language sets `locale` (when it isn't `SITE.defaultLocale`) and `alternates`, a map of hreflang code to path that includes the page itself; every page of a pair lists the same map. `seo.meta(path)` then returns `locale` and `alternates` (hreflang links with `x-default` on the default locale's path, last) for the head's `<link rel="alternate">` tags, the WebPage node's `inLanguage` follows the page's locale, and `sitemapXml()` writes the same links as `xhtml:link`. `images` lists image paths under the page in the sitemap as `image:image`. Both namespaces are declared only when a page uses them, so a one-language sitemap is unchanged. `seo.problems()` reports an alternate that isn't registered, doesn't link back under the page's own locale code, or leaves out the page itself. `RouteMeta` gained the required `locale` and `alternates` fields, so a site that builds a `RouteMeta` by hand adds them.

### Sites without trailing slashes (1.28.0+)

A site with translations or more than about 200 pages serves a sitemap index (3.13.0+). `createSitemapIndex(SITE, SITE_PAGES, nameOf)` from `@milindkusahu/site-kit/seo/sitemap-index` groups the indexable pages by the name you give each one (`({ locale }) => locale ?? "en"`): `names()` lists the groups, `child(name)` is the XML for `/<name>-sitemap.xml`, `index()` the XML for `/sitemap_index.xml` (`SITEMAP_INDEX`), and `robots()` the `robots.txt` that names the index. Serve `index()` at `/sitemap.xml` too, because the audit and the deploy check start there.

A site whose live URLs have no trailing slash (`/about`, not `/about/`) sets `trailingSlash: false` in `SITE`. Canonicals, hreflang, the sitemap, `llms.txt`, breadcrumbs and schema URLs then drop the slash (the home stays `https://example.com/`), and `seo.problems()` asks for slash-less paths in `SITE_PAGES`. Leave it out and nothing changes.

The audit's `tech/schema` (1.28.1+) treats a locale home (a page whose `x-default` alternate is `/`) as a home, so it needs no BreadcrumbList. The audit's `tech/hreflang` (1.28.0+) fetches an alternate the crawl didn't reach (a sitemap that lists only the default locale, with no `<a>` to the others) before calling it one-way.

### Trailing-slash redirects (1.7.0+)

End an Astro build with `astro build && site-kit redirects && site-kit markdown`. `site-kit redirects [dir]` (default `dist`) finds every built page (`<path>/index.html`) and writes `/<path> /<path>/ 301`, `/<path>/index.html /<path>/ 301` (1.14.0+) and `/index.html / 301` into `<dir>/_redirects`, so Cloudflare's `auto-trailing-slash` never answers with a 307. Rules from `public/_redirects` stay first and win; a source they already redirect isn't doubled. Running it twice gives the same file. It fails past Cloudflare's 2,000 static rules.

A site whose pages are built as files with no trailing slash (Astro `build.format: "file"`, `about.html` served at `/about`) sets `"redirects": { "trailingSlash": false, "status": 308 }` in `site-kit.config.json` (1.30.0+). The command then writes `/<page>/ /<page> <status>` for every `<page>.html` except the home and `404.html` (`status` defaults to 301).

### Per-page share cards (1.47.0+)

`site-kit og` renders one 1200 x 630 PNG per page from the site's own designed card layout, so a site never hand-writes a render script. Point `site-kit.config.json` at the layout module: `"og": { "layout": "design/brand/og/cards.mjs" }` (`dir` defaults to `public/og`). The module exports `cards`, one entry per page with a `slug` (lowercase letters, digits and dashes, no two alike) and whatever else the layout needs (headline, sub line, photo), and `html(card)`, which returns the card's whole HTML document. For each card the command writes `<slug>.html` next to the layout, so the layout's relative font and photo URLs resolve from its own folder and every card's source can be committed, then opens it in Playwright's Chromium at 1200 x 630, waits for the fonts and saves `<dir>/<slug>.png`. It needs `@playwright/test` and its Chromium in the project. It overwrites `<slug>.html` and `<slug>.png` each run, so keep nothing else of that name in the layout's folder, and it leaves the files of a card you remove from `cards`: delete those yourself. An error in `html(card)` or in the render names its card. Point each page's `ogImage` in `SITE_PAGES` at its card (`/og/<slug>.png`); `bun run audit` then fails a page whose card is missing or the wrong size, and with `--launch` two pages that share one (`brand/og-*`, above).

The kit draws nothing itself: the layout is the one the design gate chose. Text anti-aliasing differs between macOS and Windows, so cards rendered on the two machines differ in the text pixels; render and commit them from one machine.

### IndexNow (1.17.0+)

Put a key in `site-kit.config.json`: `"indexnow": { "key": "<8 to 128 letters, digits or dashes>" }` (generate one with `node -e "console.log(crypto.randomUUID().replaceAll('-',''))"`). The key is public by design: it is served as a file. End the build with `site-kit indexnow key` (writes `dist/<key>.txt`; pass a directory to change it), so the key file ships with every deploy. After a production deploy, `site-kit indexnow ping https://<domain>` reads the live `/sitemap.xml` (following a sitemap index), checks that `/<key>.txt` serves the key, then POSTs the URLs to `https://api.indexnow.org/indexnow` in batches of 10,000, keeping only URLs on that host. It exits 0 only on 200 or 202. `--dry-run` reads the sitemap and prints the count without sending anything.

### Schema validity (2.0.0+)

The audit checks that structured data is complete, not only present. `tech/schema-props` fails a VideoObject without `name`, `thumbnailUrl` or `uploadDate`, an Article (or BlogPosting, NewsArticle) without an `image` or an author with a `url`, and any node whose `dateModified` is before its `datePublished`. With `--launch`, `tech/schema-sameas` also fails an Article author or a publisher with no `sameAs`, once per author or publisher. A string author, or a dateModified earlier in the day than a date-only datePublished, are read the way search engines read them. Add `published: "YYYY-MM-DD"` to a page in `SITE_PAGES` so `datePublished` is the real first-publish date; without it `lastUpdated` is still used, so existing output doesn't change. `seo.problems()` fails a `published` that isn't a real date or is after `lastUpdated`.

### Internal link rules (2.0.0+)

These rules count only links inside a page's `<main>`: nav and footer links don't count. `links/contextual-inbound` needs 2 or more links from other pages' main content to every indexable page except the home and trust pages (`<main data-page-type>` of legal, contact, changelog, about, author or utility: Milind, 2026-12-10). A page with no `data-page-type` is checked, so a site that doesn't set it sees its legal pages fail until it does. `links/brief-anchor` checks that each internal link a page's brief plans (`internalLinks` in `docs/briefs/`) is in its main content with the planned anchor; a planned link to a page the crawl didn't find (a later release) is skipped. `links/anchor-conflict` fails one anchor text that points to two different pages of the same language (`<html lang>`), so a translated page's link to its own locale's twin passes; `zh-CN` and `zh-TW` count as two languages, `es` and `es-ES` as one (3.4.0+). `links/depth` fails a page more than 3 clicks from the home page; it follows every internal link, nav included, because depth is about crawl reach. `tech/orphan` is unchanged.

### Sitemap images, srcset and theme pairs (2.0.0+)

End the build with `site-kit sitemap-images`, for example `astro build && site-kit redirects && site-kit sitemap-images && site-kit markdown`. It reads each built page's `<main>` and adds its content images to that page's entry in `dist/sitemap.xml` (or the child sitemaps of an index) as `image:image`, so the sitemap needs no hand list. It skips decorative, tiny (under 100 px), empty-alt, `data:` and SVG images, images on other origins, images marked `data-markdown="skip"` and the dark half of a light and dark pair, keeps hand-listed entries, and running it twice changes nothing. The audit fails `tech/sitemap-images` when a page's content images are missing from its sitemap entry, `onpage/img-srcset` when an image with a `width` over 800 has no `srcset` (and `sizes` with `w` descriptors), and `onpage/theme-pair` when light and dark copies of one image are two `<img>` tags switched by CSS instead of one `<picture>` with a `<source media="(prefers-color-scheme: dark)">`, or a dark twin hidden with `aria-hidden="true"` and `alt=""`. The twin is the way to go on a site with a manual theme toggle, which a `<picture>` can't follow.

### Near-duplicate titles and the IndexNow key (2.0.0+)

`onpage/near-duplicate-title` fails two indexable pages whose titles have the same words once case, punctuation, stop words, word order and the shared ` | Brand` suffix are ignored. Direction still counts, so "PNG to JPG" and "JPG to PNG" pass (also Spanish "a": "png a jpg"). Exact repeats stay `onpage/duplicate-title`. With `--launch`, `tech/indexnow-key` fails unless the site has an IndexNow key (`indexnow.key` in `site-kit.config.json`, or a bare `public/<key>.txt` holding its own name) and serves `/<key>.txt` with exactly that key. The workflow's deploy hook pings IndexNow with only the URLs whose sitemap `lastmod` changed.

### Lean content (3.0.0+)

A tool site's pages exist to give the visitor a tool. On 2026-12-14 quickvideocutter.com had 2 of 124 URLs indexed: its pages had no `data-page-type`, so every content check had skipped them, no page had an image of its own, and up to 76% of a page's sentences repeated other pages. `bun run audit` now fails:

- `content/page-type`: an indexable page whose `<main>` has no `data-page-type`, or one that isn't a content type (home, tool, howto, comparison, explainer, hub) or a trust type (legal, contact, changelog, about, author, utility). The gate fails closed: before 3.0.0 such a page silently skipped every content check.
- `content/own-image`: a content page with no image used only on that page, in its language (two for a how-to). Author photos and an illustration shared by several pages don't count; a translation may reuse its own page's screenshot. A `<video>` counts. Hubs are exempt. An optimized Next.js image counts as the file in its `url` parameter (3.0.1).
- `content/shared-text`: a content page with 5 or more sentences of 12+ words where over 30% of them also appear on another page in the same language.
- `content/tool-length`: a tool page with more than 1,000 words of copy outside `[data-tool]`, or a tool or home page over its brief's `maxWords` (or, for a page without a brief, its limit in `docs/seo/text-limits.json`, below).
- `content/serves-tool`: a guide (howto, comparison, explainer) whose brief names `servesTool` and that doesn't link to it before the second h2.

`bun run plan` fails a tool or home brief without `maxWords` at or under the median competitor (`minWords` no longer applies to them, and the audit's `content/depth` skips them), a guide brief without `servesTool` (a tool or home page in the silo, linked in `internalLinks`) or without `approved: { "on": "YYYY-MM-DD", "by": "<judge and judgement id, or Milind>" }`, and more than 2 guides serving one tool.

### Room for what competitors miss, and pages that rank (3.9.0+)

- **`openGaps`.** A tool or home brief may set `maxWords` above the median competitor by up to 20%, or 100 words where that is more, when it lists what the top results leave open: `"openGaps": [{ "what", "missingFrom", "evidence": { "source", "text" }, "filledBy" }]`. `missingFrom` names at least 3 pages from the brief's `competitors`, `evidence.source` is `gsc`, `paa`, `ai-fanout` or `reddit` with the query or question as `text`, and `filledBy` is `feature`, `image`, `table` or `text`. At least one gap must be filled by text or a table, because a feature or an image needs no extra words. The brief's older `gaps` field is something else (topics the competitors cover and our outline didn't) and makes no room. Without `openGaps` the median stays the ceiling, so an older brief passes as before.
- **`docs/seo/text-limits.json`** holds the same fields for pages without a brief, on a site that has no silo: `{ "pages": [{ "path", "type", "query", "competitors", "maxWords", "openGaps" }] }`. `site-kit plan` checks it like a brief, and refuses a page that has one. An entry with only `path`, `type` and `query` names the page's main query and leaves its limit as it was.
- **`docs/seo/rank-records.json`** lets a page in the top 10 for its main query stay over its limit, for `content/tool-length` only. The workflow plugin's `rank-record.mjs` writes it from Search Console, never a person. It runs out 60 days after it was read, needs 30 impressions in 28 days, and the page may not grow past the words it had. The audit reads the file and never asks Google.
- Translations are judged as before: a translated tool page by the 1,000 words, a translated home page by nothing. A limit or a record of the main page doesn't reach them.
- `site-kit words --own <url>` counts a page of the site itself exactly as the audit does.

### Pages moved from a live site (3.4.0+)

A page moved as it is from another system carries `"moved": { "from": "<saved page>", "on": "YYYY-MM-DD" }` in `docs/silo.json`. `from` is the saved live page in this repo, or `file#key` for one page inside an archive (`.json` or `.json.gz`). `site-kit plan` fails it unless the file exists, the file name or key holds the page's slug, and the archive has that key, so a new page can't claim it.

For a moved page and its translations the audit leaves out the rules that need new text or pictures: `content/question`, `content/howto-image`, `content/images`, `content/own-image`, `content/original-data`, `content/entity`, `content/entity-depth`, `content/main-subject`, `content/depth`, `content/stock-phrase` and `content/paragraph-length`. Since 3.8.0 also search terms, AI questions, word limits and brief coverage: `content/serp-*`, `content/ai-*`, `content/tool-length`, `content/external-link`, `content/entity-schema`, `content/howto-steps` and `plan/brief-missing` (Milind, 2026-12-26). Every other rule still runs, and pages the move adds keep them all.

### Parity with the old site (3.8.0+)

A site that replaces a live one says so in `site-kit.config.json`: `"migration": { "from": "https://<domain>" }`. Then:

- **`site-kit parity snapshot`** reads the old site while it is up, logged out: every address in its sitemaps, in WordPress's public lists and in the pages' own hreflang links, with each page's title, description, h1, canonical, robots, hreflang, schema, dates, words, images and controls. It writes `docs/parity-snapshot.json`, which is committed, so the check still runs when the old site is gone. Drafts, private pages and preview addresses are never read. It refuses when an address stays unreadable, and when the domain already answers with the new site (`<main data-page-type>`).
- **The audit** compares the build with the snapshot by itself (`parity/<kind>`), and `site-kit parity [base-url]` does it alone. Every old address, image and sitemap answers 200, or one permanent redirect to a 200 (not to the home page). What a page lost or changed fails; what the new page adds doesn't. A picture is looked for by its file name, so another folder, format, size or hash is no loss. A word count fails under 90% of the old one, a date fails when it isn't the same moment or lost its time.
- **`docs/parity-accepted.json`** holds the wanted differences: `{ "accepted": [{ "kind": "title", "pages": ["/a/", "/es/*"], "why": "...", "date": "YYYY-MM-DD", "decision": "<judgement id>" }] }`, or `"milind": "<his words>"` in place of `decision`. An address, schema, canonical, robots, date or lastmod difference takes only his words. An entry for a page that no longer differs fails.
- **`site-kit parity [base-url] --live`** reads the old site again first and saves what it read. A pass is noted inside `.git` for that code. Until the first recorded deploy, `deploy-check` refuses without such a pass from the last 24 hours, and `site-kit parity cutover` says whether there is one.
- **`site-kit plan`** fails an unticked design step (🎨) that draws no "new page" or "new control", unless `docs/SPEC.md` quotes Milind's words for it under `## Redesign asked for`.
- **`verify/evidence/parity.json`** holds the counts, the old pages that are a redirect now (`redirected`, never counted as equal), the pages the old site hadn't (`newPages`), and the controls each page has more of than the old one (`newControls`).
- **A move built in steps** lists the addresses it hasn't reached in `"later": ["/es/*"]` under `migration`. Only an address with nothing there yet (a 404, an empty feed) waits; a page that exists is always compared. `--live` fails while the list is there, so no cutover goes past it.
- **`"templates"`** under `migration` names the layout files the moved pages are built from. The workflow plugin reads it to tell a copied page from a new one.

A translation counts as planned through its own hreflang links: the audit takes the page its `x-default` names, when that page was crawled and lists the translation back. An unplanned English page still fails with all its translations. Of the brief rules, a translation gets those that don't read English words: pictures, steps, original data, `content/entity-schema`, `content/external-link` and `content/internal-link`.

`content/tool-length` doesn't count a table of files: one where every body row has a download link (a `download` attribute, a `type` such as `application/vnd.android.package-archive`, a file extension, or a link labelled "Download" to another host). `site-kit words` counts competitor pages the same way.

The consolidated design's homepage needs a `guides-hub` section only when `docs/silo.json` plans a guide (howto, comparison or explainer); a tool site with no guides doesn't draw an empty one (3.0.2).

### Analytics and verification tags (1.7.0+)

```astro
---
import { parseTrackingConfig } from "@milindkusahu/site-kit/seo/ads";
import { analyticsSnippet, verificationMeta } from "@milindkusahu/site-kit/seo/analytics";
const tracking = parseTrackingConfig(import.meta.env);
const analytics = analyticsSnippet(tracking, { redactParams: ["t"] }); // optional, 1.10.0+
const verification = verificationMeta({ google: tracking.googleVerification, bing: tracking.bingVerification, yandex: tracking.yandexVerification });
---
{verification.map((m) => <meta name={m.name} content={m.content} />)}
{analytics && <script is:inline set:html={analytics} />}
```

`PUBLIC_GTM_ID` wins over `PUBLIC_GA_ID`; with neither the snippet is empty. The snippet sets Consent Mode v2 to denied in the EEA, the UK and Switzerland before anything else runs, and loads the Google script only after the page `load` event. From 3.4.3 it never loads it on `localhost`, `127.0.0.1`, `[::1]` or `*.workers.dev`, so test runs and previews aren't counted as visitors; the consent default still runs there. Core Web Vitals measured on a preview therefore leave out Google's script, and the run on the live site includes it. A malformed ID throws at build time rather than shipping. Set `"analytics": true` in `site-kit.config.json` (or either env variable) so the CSP allows Google's hosts. From 1.14.0 `connect-src` also allows `https://*.googletagmanager.com`, `https://*.g.doubleclick.net` and `https://www.google.com`, where GA4 sends its Google signals beacons.

`redactParams` (1.10.0+; Tag Manager too from 1.15.0) removes the named query parameters, and the hash, from the `page_location` and same-site `page_referrer` that every Google tag on the page records. It sets them with `gtag("set")` before any tag loads: the Google tag's own page_view ignores values passed to `config`, so before 1.15.0 the redaction didn't reach a live property's hits. Use it for parameters that carry what a visitor typed, such as a share link's `?t=`: without it, GA4 sends the full URL, so the text reaches Google on every page_view and event, and on the next page as the referrer. Other parameters (`utm_*` included) are kept.

**Which ID:** GA4's setup now hands out a Google tag with a `GTM-…` ID ("Install manually", `gtm.js?id=GTM-…`). Put it in `PUBLIC_GTM_ID` as it is; there is no need to look up the `G-…` measurement ID. Redaction, consent and `gtag("event", …)` calls all work through it (checked on a live property 2026-11-28).

## Uneven columns (1.24.0+)

`import { touchTargets } from "@milindkusahu/site-kit/playwright/touch";` then `expect(await touchTargets(page)).toEqual([]);` after `page.goto(...)` on a 360 x 663 touch viewport (Milind's phone), and again after opening each panel. It returns `{ rule, detail }[]` for the controls inside `main` (or `{ scope: "<selector>" }`): `small`, a button, styled link, field, select, summary or chip (a `label[for]` of a radio or checkbox) under 44 x 44 px; `slider`, a range input under 240 px wide or 44 px tall; `crowded`, a target under 44 px less than 8 px from another (spacing makes up for a small target, as in WCAG 2.5.8, so two thumb-sized segmented buttons or accordion rows may touch); `icon-wraps`, a label or button whose icon sits on a line of its own above or below its words (a grid or column-flex control stacks on purpose and is skipped). Links inside running text (for size and for a wrapped icon), hidden and `inert` controls are skipped. Limits are in `TOUCH_LIMITS`, and `touchProblemsInPage` is the same check as a plain function for tools that drive their own Playwright (the workflow's design-audit and flow-walk). Added after internzap_in, 2026-12-16: a 54 px zoom slider and 32 px chips passed every check at 390 px.

`import { unevenSiblings } from "@milindkusahu/site-kit/playwright/layout";` then `expect(await unevenSiblings(page)).toEqual([]);` after `page.goto(...)` at 1440 px. It returns `{ selector, heights }[]` for every grid or row-direction flex container whose side-by-side columns (same top within 2 px, each at least 40 px tall) hold content that differs in height by more than `tolerance` (default 8 px). A column counts only when it is at least 160 px and a quarter of its row wide (1.24.1+), so a button beside a field, an avatar beside a bio or an icon beside a label is never compared. Grid items stretch, so it measures what is inside each column, and a stretched empty column counts as short. It skips containers inside `nav`, `header` and `footer`, hidden, absolutely positioned and sticky children (a sticky sidebar beside an article, 1.24.1+), columns shorter than 40 px (chip and pill rows) and columns stacked on a phone. Mark an intentional gap with `data-uneven-ok` on the container or any ancestor.

## Touch swipes (1.35.0+)

`import { swipe } from "@milindkusahu/site-kit/playwright/gestures";` then `await swipe(page, { x: 200, y: 600 }, { x: 0, y: -300 });` in a test on a touch project (`hasTouch`, such as `devices["Pixel 7"]`). It sends a touch start, eight touch moves and a touch end through CDP `Input.dispatchTouchEvent`, so Chrome scrolls the page or a sideways row the way it does for a finger. Use it instead of `Input.synthesizeScrollGesture`: on GitHub's Linux runners that gesture scrolls nothing while it works on macOS (fontgeneratorcopy.com's two phone swipe specs failed on every CI run from 2026-12-01 to 2026-12-05 for this reason). `from` is in CSS pixels of the viewport, so take it from a fresh `boundingBox()`.


## Pinch, Android Back and saved files (1.45.0+)

`import { androidBack, pinch } from "@milindkusahu/site-kit/playwright/gestures";` on a touch project:

- `await pinch(page, { x: 195, y: 400 }, { from: 60, to: 260 });` puts two fingers side by side on the point and moves them from a 60 px gap to 260 px (zoom in; swap the numbers to zoom out), through the same CDP touch events as `swipe`. On a page that allows zoom, Chrome zooms the visual viewport (`visualViewport.scale`); an element with `touch-action: none` gets two-finger `touchmove` events for its own zoom instead.
- `await androidBack(page);` does what the Android Back gesture does in Chrome: a close request when a modal `<dialog>` or an auto popover is open (Escape sends the same close request), otherwise one step back in history (`page.goBack()`). A `CloseWatcher` the page made itself can't be seen from outside, so a page that relies on one needs the real phone.

`import { saved } from "@milindkusahu/site-kit/playwright/files";` then
`expect(await saved(page, () => page.getByRole("button", { name: "Download" }).click())).toEqual({ name: "photo-square.jpg", format: "jpeg", width: 1080, height: 1080 });`.
It waits for the download the action starts and reads the saved bytes: an image's format and stored pixel size (before EXIF rotation, from `image/header`), or `{ format: "zip", entries }` for an archive (from `image/zip`), or `format: null` for anything else. The file name never decides the type. `describeDownload(download)` and `describeFile(name, bytes)` do the same for a download or bytes you already have. Upload fixtures with Playwright's own `locator.setInputFiles(paths)`.
## Markdown for agents

Agents that send `Accept: text/markdown` get each page as Markdown, and browsers still get HTML. Every response from the Worker carries `Vary: Accept`. The Markdown answer carries `Link: <page>; rel="canonical"` (1.9.0+), and a copy fetched by its own `.md` URL gets `X-Robots-Tag: noindex` plus the same canonical link, so search engines index the page, never its copy. This replaces Cloudflare's own Markdown for Agents, which needs the Pro plan. It works on any Workers plan.

1. After the build, write a `.md` copy next to every page: `"build": "astro build && site-kit markdown"`. Each copy has front matter (title, description, url) and only the page's `<main>`, with absolute links. The first `[data-tool]` element becomes one sentence pointing at the page and any other `[data-tool]` regions are dropped (1.21.1+), and `dist/404.md` gets links to the sitemap and llms.txt. Pages without a `<main>` and the service worker's `/offline/` page are skipped. Any element marked `data-markdown="skip"` (1.24.0+), and everything inside it, is left out of the copy. Use it for a visual twin that can't be `aria-hidden`, such as the dark-mode image of a light and dark pair. Since 3.16.0 a copy also keeps a definition list as `- **Term**: answer`, marks each `<summary>` as bold, puts a space between neighbouring links, images and labels that only CSS keeps apart, keeps code marks in tables, and makes `#part` links absolute. A `<nav>` inside `<main>` is left out when every link in it goes to a part of the same page, or to a page in the page's own `BreadcrumbList` schema; any other nav stays.
2. Serve the site through the kit's Worker in `wrangler.jsonc`. No Worker file in the project:

   ```jsonc
   "main": "node_modules/@milindkusahu/site-kit/dist/agent/worker.js",
   "assets": {
     "directory": "./dist",
     "binding": "ASSETS",
     "run_worker_first": ["/*", "!/_astro/*", "!/images/*", "!/og/*", "!/icons/*", "!/fonts/*"],
     "html_handling": "auto-trailing-slash",
     "not_found_handling": "404-page"
   }
   ```

   List every folder that holds only static files as a `!/folder/*` pattern. Those requests skip the Worker and stay free.
3. Test it under `wrangler dev`: add a spec to `verify/` with
   `import { markdownTests } from "@milindkusahu/site-kit/playwright/markdown";` and
   `markdownTests({ path: "/a-tool-page/", heading: /^# .+$/m });`

Optional settings go in `site-kit.config.json`: `"markdown": { "dir": "dist", "skip": ["offline"], "toolNote": "This page has a free photo tool that runs in the browser. Open {url} in a browser to use it.", "origin": "https://example.com" }`. The origin comes from the homepage's canonical link when it isn't set. On a site with translations, `toolNote` takes one note per language (3.16.0+): `{ "en": "Open {url} to use the tool.", "pt": "Abra {url} para usar a ferramenta." }`. The page's `<html lang>` picks it, `pt-BR` falls back to `pt`, and the command fails on a page whose language has no note, or when one note lacks the `{url}` the others have. A site that writes its own `404.md` during the build keeps it with `"skip": ["offline", "404.html"]` (3.16.0+).

**Cost.** Static files never count as Worker requests. Page requests that match `run_worker_first` do. Workers Free allows 100,000 Worker requests a day (it resets at midnight UTC). Past that limit, page requests fail with an error instead of falling back to the static file. Workers Paid ($5 a month, 10 million requests included) covers it. Use Workers Paid on any site that could pass about 100,000 page views a day.

`site-kit audit <live-url> --launch` checks that the homepage answers `Accept: text/markdown` with Markdown. Local and preview hosts skip that check, because `astro preview` doesn't run the Worker. The Playwright helper covers it there.

## Held pages (3.5.0+)

A page is held while its release (2 or later) has no `liveOn`: finished, checked and in the repo, but the public can't tell it exists. This lets a site build every page now and publish a few each week (`RELEASE_CAP`, 6, in `checks/plan/macro.mjs`, translations counted).

- **One function.** `heldPaths(plan)` from `@milindkusahu/site-kit/held` returns the held paths (translations included). `plan` is `docs/silo.json`, or `docs/releases.json` for a site with no silo. A plan with no `releases` array holds nothing, so a site that hasn't adopted release plans builds as before.
- **Release plan for a site with no silo.json:** `site-kit releases init https://<domain>` writes `docs/releases.json`: `{ "releaseEvery": 7, "releases": [{ "n": 1, "liveOn": "<today>" }], "pages": [{ "path": "/x/", "release": 1 }, { "path": "/y/", "release": 2, "translations": ["/es/y/"] }] }`. Every address live today is release 1; each new page names its release, and `site-kit audit` fails one that no release names (`plan/unplanned-page`). A release that isn't live has no `releases` entry; the publisher adds `{ "n": 2, "liveOn": "..." }` when it goes live.
- **The build.** `site-kit held` writes `src/lib/seo/held.json` (`{ "held": [...] }`) from the plan; run it before every build. `site-kit plan` fails a committed file that is stale (`held`). The site's registry is `applyHeld(ALL_PAGES, held, heldMode(process.env))`, where `held` is the whole imported `held.json` (`{ held, liveOn }`), not its `held` list from `@milindkusahu/site-kit/seo/held`. In the normal build (`live`) a held page and its translations leave the registry, so routes, sitemap, `llms.txt`, Markdown copies, feeds, menus, related links, schema and hreflang (also the other pages' alternates that name it) no longer have it. With `SITE_KIT_HELD=include` (`preview`) every held page stays, `indexable: false`, so it is noindex and outside the sitemap and `llms.txt`. **Routes, menus, footers, related rows, feeds and language lists must read `SITE_PAGES` (the filtered list), never `ALL_PAGES`:** `site-kit plan` fails any file under `src/` other than `src/lib/seo/site-pages.ts` that names `ALL_PAGES` (`held`), and the audit fails a served held page or a link to it. Routes must come from the registry (Astro `getStaticPaths`, Next `generateStaticParams` with `dynamicParams = false`), so a held page's address is a 404.
- **Every built file, names, dates.** `site-kit audit <url> --dist <folder>` (default `dist`) also reads every built text file (HTML, scripts, JSON, search index, service worker, image sitemaps, `_redirects`, feeds) for each held address (`plan/held-page-leak`). A plan page's optional `names` (`"names": ["Wingdings 3 translator"]`) are searched in every file and in the text of every crawled page, as whole phrases ignoring case. A count in the text ("all 12 tools") comes from `liveCount(pages, matches)`, never a typed number. A redirect to a held page waits with it: `onlyLive(pages, redirects, (r) => r.to)`, and the old page stays up meanwhile. `site-kit held` also writes `liveOn` (path to date) into `held.json`; `applyHeld` then sets `published` to that day (and `lastUpdated` to it if earlier), and the audit fails a schema `datePublished` that differs (`plan/published-date`). Text taken off a live page because "the new page covers it" is removed only in the commit that makes the new page live: a writing rule, not a check.
- **A site moved from another platform.** Add `"liveFrom": ["docs/research/url-lock.json"]` to the release plan (`docs/silo.json` or `docs/releases.json`): the site's own list of what was live, read and never edited. `lockAddresses` takes every `keep[].path` in every `languages` entry (`/es/page/`; `/` becomes `/es/`), `otherClickedPaths` and a plain `paths` array, so pages live but missing from the old sitemap count. Those addresses are release 1: never held (`heldPaths` skips them), never counted toward `RELEASE_CAP`, never `plan/unplanned-page`, and `site-kit plan` fails a plan that puts one in a later release. Only an address that wasn't live is new, and held when its release has no `liveOn`.
- **Translations.** A translation is a plan page with `translationOf` (the page it translates) and its own, later `release` (`site-kit plan` fails the same or an earlier one); each counts toward `RELEASE_CAP`. `translations: [...]` on a page is the shortcut for translations that ship with it, and counts too. A held translation leaves the registry like any held page, so the other pages' hreflang and the language list (use `onlyLive`) name only live versions. Translations aren't asked for a sentence link (`plan/held-page-orphan`): their link is the language switch.
- **Links follow their target.** Two helpers from `seo/held`, both given the build's registry: `linkIfLive(pages, text, href, { from, origin })` for a link inside a sentence (the text alone while the page is held, `{ text, href }` once live), and `onlyLive(pages, items, hrefOf, { from, origin })` for a card, button, menu entry or related row that exists only to send the visitor to a page (left out whole while held). When a release gets its `liveOn` the next build turns every such link on with no edit, and the linking pages keep their `lastUpdated`. `links/brief-anchor` counts only targets in the build, so in the normal build a planned link to a held page isn't required and in the `--held` build it is.
- **No orphans, no late parents.** `site-kit plan` fails a page whose `parent` is in a later release than itself (silo pages, or `parent` in `docs/releases.json` pages). `site-kit audit --held` fails `plan/held-page-orphan` for a held page with no link inside a sentence (`<p>` in `<main>`) from a page of an earlier release, found when the batch is built.
- **The audit.** `site-kit audit <url>` on the normal build fails `plan/held-page-leak` when a held page is served (page or Markdown copy), in the sitemap or `llms.txt`, or any crawled page links or mentions its address (link, hreflang, schema, text). `site-kit audit <url> --held` on the second build fails `plan/held-page-missing` (not built), and `plan/held-page-indexable` (not noindex, or in the sitemap); it then checks each held page like a live one. `runAudit(base, { held: "include" })` is the same.
- **Every batch, as it will be on its day.** `site-kit batches [--only N]` runs, for each release that isn't live yet, the build with that release and those before it live (the dates simulated), the audit on it and the unit tests; `site-kit.config.json` names the commands: `"batches": { "build": "bun run build", "serve": "bunx wrangler dev --port {port} --ip 127.0.0.1", "test": "bun run test", "dist": "dist" }`. `held.json` is put back afterwards. A hard-coded page count or a wrong order fails there, while someone is at the keyboard. Browser tests stay for the batch that ships next. `readReleasePlan(root, { file })` reads the release data from another file (the publisher reads it from `main`).
- **The held build has its own folder.** Build it into `dist-held` (`SITE_KIT_HELD=include astro build --outDir dist-held`); `site-kit plan` fails a script that sets `SITE_KIT_HELD` and doesn't name `dist-held`.
- **Both builds in `bun run check`.** Build and audit the normal build, then build with `SITE_KIT_HELD=include` into another output folder and audit it with `--held`.

- **Writing an address.** `isLive`, `linkIfLive` and `onlyLive` resolve the href like a browser: against `from` (the page's own path, default `/`) and `origin` (the site's), so `held/`, `./held/`, `../held/`, `/held`, `/held/?x=1#y` and `https://<origin>/held/` all name the held page, and an address on another site or a `mailto:` is always live. Only pages count: an address nobody registered is plain text too, so don't pass asset paths. The audit resolves every `href`, `src`, `poster` and `content` the same way, and also matches the percent-encoded form of an accented path.
- **Files of a held page.** In the normal build, a file whose name carries the held page's slug (`/og/held-one.png`, `/images/held-one-640.webp`), or that the plan page lists in `files`, fails `plan/held-page-leak` unless a live page uses it. Render share cards and images from the live list, or leave them out of the normal build.
- **Names.** A page of a later release needs `names` (`site-kit plan` fails without; translation entries are exempt): phrases only its topic uses. A name is a leak in a heading, the title, a meta tag, JSON-LD, a menu or footer, a bare list item, card or link, and any non-HTML built file. A sentence may name a held tool ("soon you can try the Held One Tool"), and so may a list item that is a sentence (at least 4 other words). Choose distinctive names: a common word flags live pages.
- **liveOn can't be in the future.** `site-kit plan` fails a `liveOn` later than today in UTC+14, the first time zone to reach it, so a day that has begun in India never fails. The home page `/` can't be in a later release.
- **Batches build in a copy.** `site-kit batches` copies the project to a temporary folder (without `dist`, `.git`, `target`, `.next`, `.astro`, other caches and every `.env*` file; the copy gets its own `node_modules` as a clone-on-write copy (`cp -c` on macOS, `--reflink=auto` on Linux), else an install from `bun.lock`, else a plain copy, so a build that writes into it can't reach the real one, and the values of `.env`, `.env.local`, `.env.production` and `.env.production.local` go to the build through its environment, read the way the build reads them: through the site's own Vite `loadEnv("production", root, "")` when its `node_modules` has Vite (Astro builds with it), otherwise Node's `util.parseEnv` plus `$NAME`, `${NAME}`, `${NAME:-default}` expansion and `\$` for a literal dollar; comments after values, quotes, and multi-line quoted values follow those parsers), and for each state writes the simulated plan there, sets `SITE_KIT_BATCHES=1` and `SITE_KIT_RELEASE_PLAN` for the build, the server and the tests (so a build that runs `site-kit held` keeps the simulated state), builds, serves, audits and tests. The project's `dist`, `held.json` and plan are never touched, so Ctrl+C, SIGTERM, SIGHUP, SIGKILL or a crash can't leave a simulated build or an invented date in them. Whatever it can catch removes the copy and kills the server (a process group on macOS and Linux, `taskkill /T` on Windows, which is not tested here). SIGKILL can't be caught: it leaves the temporary folder and possibly the server, never the project. At the start of each run, what a dead run left is cleaned up, but only what is proved to be its own: the lock names a copy that is a real folder (not a link), a direct child of the OS temp folder, named `site-kit-batches-*`, holding the mark the run wrote; the copy is removed only then. A server pid in the lock is stopped only when its working folder or command line lies in that copy and it started no earlier than the run; otherwise (it can't be read, it started before, the lock is half written) it is left running and its pid is printed. On Windows nothing is stopped from an old lock: the pid is printed. After each state it compares the real `dist`, `held.json` and plan files with what they were and fails `batches/real-project-changed` when a build wrote into them by an absolute path (it can't stop that, only report it; the message says to build again before any deploy, because `dist` may then hold a simulated batch). One run per project at a time through a lock in the OS temp folder that holds the run's pid: a dead run's lock is taken over, a live one's is an error naming it. `--only N` fails when release N isn't waiting; a site whose release 1 isn't live yet is checked as if it went live today; no plan at all is an error.
- **The audit reads the build folder.** For a site that has adopted held pages `runAudit` looks in `<root>/dist` unless you pass `dist`; `site-kit audit` uses `dist`, or `dist-held` with `--held`, unless you give `--dist <folder>` (a `--dist` with no folder is an error). `plan/held-dist-missing`: no such folder. `plan/held-dist-wrong`: it holds no HTML file for the home page or for more than half of the crawled pages, so it reads nothing. Every file is read as text unless it has a binary extension or NUL bytes (`.gz` is unzipped; extensionless, `.rsc`, `.yaml`, `.xsl` are read); the result's `notes` says how many binary files were skipped, and a file over `maxFileBytes` (50 MB) fails `plan/held-file-unread`. A crawl that found no page at all fails too. **What no check can read:** an address that JavaScript builds from parts (`"/" + slug + "/"`) or fetches from another service.
- **Adopting held pages (read this before the first `site-kit held`).** A site has adopted when it has `docs/releases.json` (which exists only for held pages), or `src/lib/seo/held.json`, or a code file (`.js`, `.mjs`, `.ts`, `.tsx`, `.astro` and the like, anywhere except `node_modules`, build output, `docs` and `public`) imports or re-exports `held.json` or the kit's `seo/held`, or calls `applyHeld` (comments, Markdown and strings that only mention them don't count, and a wrapper outside `src/` does); from then on a missing `held.json` is an error in `plan`, `audit` and the build (git-ignoring or deleting it would publish everything). Make it once, by hand, and commit it: `site-kit releases init https://<domain>` for a live site without a `docs/silo.json`, or `site-kit held --rebuild` when the plan is already written (a `docs/silo.json` with a later release). `site-kit held` alone refuses when there is no earlier list to compare with. A `docs/silo.json` alone is not adoption. Until a site has adopted, every check behaves as before 3.5.0 (`site-kit plan` and `site-kit audit` give the same findings as 3.4.3, including `plan/release-early`; compared on the eight sites that have a `docs/silo.json`). A site that shipped release 2 without recording its `liveOn` would have those live pages held after adoption, so first read the live sitemap, give every release that is live its `liveOn` in the plan (a page of it that is live and isn't in the sitemap needs `liveFrom` too), and only then make `held.json` and look at it: it must list exactly the pages that are not live. A site with no `docs/silo.json` starts with `site-kit releases init https://<domain>`.
- **Next.js is not supported yet.** `dynamicParams = false` fails with `cacheComponents`, and with `notFound()` a held address answers 200 on its first request. `site-kit held`, `site-kit releases init` and `site-kit plan` stop on a site that depends on `next` with "not supported yet". Held pages work on Astro only.
- **A broken or shrunk held.json.** The plan is the source of truth. `site-kit held` refuses a held list that shrinks without a `liveOn` or a removed page, and a held.json it can't read (a merge conflict); when the file is missing it takes the last committed version from git's history (found from the site's own folder, so a site in a subfolder of its repo works), so deleting it doesn't get past the guard; if no earlier version can be found (no git, never committed) it stops and names `--rebuild` instead of writing a shorter list in silence (`site-kit releases init` is the first adoption of a live site). A `held.json` that git ignores is an error in `plan`, `--rebuild` in a `package.json` script is an error in `plan`, and `--rebuild` refuses to run when `CI` is set. `site-kit held --rebuild` rewrites held.json from the plan whatever it was and prints the pages that become public; use it when a page was moved to release 1 on purpose or after a merge conflict.
- **It fails closed.** Once a site has `held.json` or `docs/releases.json`: no release plan, `docs/silo.json` and `docs/releases.json` together, no `releases` array (a misspelt `release` is the same), no `pages`, a `liveFrom` that isn't a list or names no address, and any unknown key in `docs/releases.json` are errors of `site-kit plan`, of `site-kit audit` (`plan/release-plan`) and of `site-kit held`, which runs first in the build and stops it. `site-kit held` also refuses to shrink the held list unless the release has a `liveOn` or the page left the plan. Run `site-kit held` for the normal build and `site-kit held --include` (with `SITE_KIT_HELD=include`) for the build with held pages: a normal build refuses a shell that still has `SITE_KIT_HELD=include`, and `--include` refuses one that hasn't; an unknown option is an error. `SITE_KIT_RELEASE_PLAN` counts only inside `site-kit batches`.
- **One address.** Paths are compared through one key (`addressKey`; `keyOf` in `seo/held`): no query or hash, percent-decoded, one leading slash, no trailing slash. `/old-live` in a lock file and `/old-live/` in the plan are one address (and a plan that puts it in a later release fails), `/café/` and `/caf%C3%A9/` are one page.
- **What the audit looks for.** A held page's address in `http`, `https`, `www`, protocol-relative, relative and percent-encoded form and in other casing; its `/index.html`, `/index.md`, `.html`, `.md` and slashless forms answered (after a redirect too, unless the chain ends in a 404); its slug alone as a whole value in a JSON data file or search index, or in a script's array or object that also holds slugs or paths of live pages (a route list; a heuristic that matches quotes and brackets, so a list built in pieces isn't seen, and a word list or sentence is left alone) (top-level pages whose slug is 5+ characters; never in prose, `.md`, `.txt`, `llms.txt` or a script, where "community" or "guide" is an ordinary word); its full path (`es/about`, `es-about`, `es_about`) in a file name; its names in alt, aria-label and title attributes as well as headings. A file that is a live page's own copy (`about/index.md` for the live `/about/`) is never reported.


## The deploy check (3.6.0+)

Two commands around the deploy, so every deploy is compared with the live site and recorded: a session's, one by hand in a terminal, and the weekly publisher's.

```json
"cf:deploy": "bun run build && site-kit deploy-check https://<domain> && wrangler deploy && site-kit deploy-record"
```

**`site-kit deploy-check https://<domain> [--dist <folder>]`** runs after the build and refuses the deploy (exit 1, one line per problem) when:

- **The build adds more than a batch.** More than `RELEASE_CAP` (6) addresses the live sitemap doesn't have, translations counted. The launch is exempt: the live site answers with no sitemap, or the plan's release 1 has no `liveOn` (the passing line then says the batch rule is off). A site with a recorded deploy (the `live` tag, on `origin` or in this folder) is never the launch; it, a site whose plan says release 1 is live, and a site that answers with its own home page (its canonical link names the address) are refused when they answer with no sitemap: there is nothing to compare with. An address in the plan's `liveFrom` list (a site moved from another platform) never counts as new.
- **The build adds an unplanned or held page** (only on a site that has adopted held pages): a new address that no release names, or whose release has no `liveOn`.
- **The build drops a live address.** An address in the live sitemap, or in the plan's `liveFrom` list, that the build doesn't serve and `_redirects` doesn't send elsewhere. This is the deploy from a folder that hasn't pulled the newest `liveOn`. In a static build the files decide (`/page/index.html`, `/page.html`, or the file itself), so a sitemap entry with no file behind it fails; where a Worker renders the pages (no `index.html`, or the adapter's `_worker.js`) the build's sitemap decides. A rule from an address to itself is not a redirect away: a page's own trailing-slash rule (`/page /page/ 301`), the same as a pattern (`/* /:splat/ 301`), or the same path on another host (`www` to the apex). All dropped addresses come as one problem, named. A page removed on purpose needs a redirect in `_redirects` (exact, `*` and `:name` rules are read); there is no flag for it.
- **The build lacks a live code.** A `GTM-…`, `G-…` or `ca-pub-…` ID, or the content of a `google-site-verification`, `msvalidate.01`, `yandex-verification`, `p:domain_verify` or `facebook-domain-verification` meta tag, that the live home page has and no built text file does (`.html`, `.js`, `.mjs`, `.json`, `.txt`; beside `dist/client`, the server code too). Usually the folder has no `.env.production`.
- **`origin` can't be asked for the `live` tag** (no network, a remote that is gone, no answer in 30 seconds): unknown is not "never deployed", and `deploy-record` couldn't push the tag either. A folder with no `origin` has only its own tag.
- **HEAD isn't what gets deployed.** Uncommitted changes (untracked files too), or a commit no remote branch has. Skipped with `SITE_KIT_PUBLISHER=1` (the publisher's checkout is a detached HEAD with `docs/` from main).

When it passes it notes the commit inside `.git` (`site-kit-deploy-check`: the commit and the time); a check that refuses or breaks off removes the note. `deploy-record` tags that commit.

It reads the live sitemap as the audit does (`/sitemap.xml`, one level of index, redirects followed). When `/sitemap.xml` is a 404 or a page, it tries `/sitemap-index.xml` and `/sitemap_index.xml`, then the sitemap `robots.txt` names (a WordPress site before its move). The sitemap and the home page are asked at the same time, and each request gets 30 seconds, then it is ended and the deploy refused (a site that hangs everywhere costs 30 seconds, not 60); each git call that asks `origin` (the `live` tag, its fetch and push) gets 30 seconds too (`SITE_KIT_GIT_MS` changes that wait, in milliseconds). A child sitemap the live index names that is a 404 or a page lists nothing and is named in the result; one that fails (a 5xx) stops the check. The build folder is `--dist`, else the first of `dist`, `dist/client` and `out` that holds a sitemap. When the live site can't be read at all (no answer, a 5xx, a home page that answers 200 with nothing readable) the deploy is refused. An unknown option is an error.

- **The launch.** A domain that answers with no sitemap needs no flag. For a domain that answers nothing at all, or is parked (every address answers with the parking page), run the script's steps one by one, with `bunx site-kit deploy-check https://<domain> --first-deploy` as the check. The flag never goes in `package.json` or on the script's call (`bun run` would hand it to the last command), and it is refused once a deploy was recorded (the `live` tag), the address answers with this site's own home page (its canonical link names the address), the live site has a sitemap with addresses, or the plan's release 1 has a `liveOn`. What it can't tell: a site that was live before 3.6.0, has no recorded deploy yet, and answers nothing but errors.

**`site-kit deploy-record`** runs after a deploy that succeeded. It asks Cloudflare which version is live (`wrangler deployments status --json`, from the site's `node_modules/.bin`, else `bunx`), writes the annotated git tag `live` on the commit `deploy-check` passed and pushes it to `origin` with force. The tag's message is what the publisher reads:

```
live

cloudflare-version: <version id>
recorded: <ISO time>
by: deploy
```

- **It tags the commit `deploy-check` passed in this folder, never whatever `HEAD` has become.** Run again by hand an hour later, after more commits, it still tags that commit, and says that `HEAD` has moved. Run it in the folder, on the machine, that deployed.
- **One passed check covers one deploy, the one made right after it.** It refuses when Cloudflare's live deployment was made before the check or more than 30 minutes after it (`created_on`, with two minutes for the clocks), when it is a rollback, when the check's deploy was already recorded and Cloudflare now serves another version, and when the tag on `origin` (fetched first) already names the live version on another commit. Those are deploys from another machine or by `wrangler` directly: record them where they were made, or deploy again. It also refuses when what is live may come from something no check passed (the check passed, the upload failed, a fix was uploaded by hand): `HEAD` was on another commit when the live deployment was made (read from the reflog, so being back on the checked commit doesn't hide it), or a file that differs from the checked commit, committed since or not, was last written before the live deployment was made. Commit, push and run the deploy script again. What it can't tell: an upload by hand, within 30 minutes of a passed check in the same folder, whose only change is a deleted file or a file git ignores (`.env.production`), or one made while this machine's clock and Cloudflare's disagree about the order.
- It refuses (exit 1, no tag) when `deploy-check` never passed in the folder (so a dirty tree or an unpushed commit never gets a tag), when that commit is on no remote branch any more, in a folder that isn't a git repository, and on a gradual deployment (two versions live). The site is live by then, so the message says what to do.
- When the push of the tag fails (no network), the tag is written locally and the message gives everything git and the server said and says to run `bunx site-kit deploy-record` again by hand.
- With `SITE_KIT_PUBLISHER=1` it prints the version, writes no tag and always exits 0: the publisher writes the tag itself after its own checks, and would read a failure here as a failed deploy.

## Upgrading to 3.0.0

3.0.0 adds the lean-content rules above, which fail pages 2.x passed. Move each site in its own session and fix what fails, in this order:

- `data-page-type` on every page's `<main>`. Expect new failures to appear after this: the other content checks only now run.
- Give each content page its own image: the tool's real result, a screenshot of the step. Never paste a shared picture under a new file name.
- Pages that repeat each other: write what is true for that page, or merge it into the page it repeats with a 301.
- Tool pages over the limit: cut copy that doesn't help someone use the tool. On 2026-12-14 fontgeneratorcopy.com's 2,100-word tool pages were indexed but averaged position 40 to 68 with almost no clicks, while the top results for the same queries had 300 to 700 words.
- Guides: add `servesTool` and `approved` to each brief, and merge guides beyond 2 per tool.

## Upgrading to 2.0.0

2.0.0 adds audit rules that fail pages 1.x passed, so the weekly sweep reports it instead of merging it. Move each site in its own session: bump to `#v2.0.0`, run `bun run check`, and fix what fails. On 2026-12-10 builds, the usual work is:

- `srcset` and `sizes` on content images wider than 800 px (`onpage/img-srcset`).
- Light and dark screenshot twins: one `<picture>`, or `aria-hidden="true"` and `alt=""` on the dark twin (`onpage/theme-pair`).
- `data-page-type` on every page's `<main>`, then 2 body links to each content page (`links/contextual-inbound`).
- Links and anchors the briefs plan (`links/brief-anchor`), and `site-kit sitemap-images` at the end of the build.
- Before launch: `sameAs` for the author and publisher, and an IndexNow key.

## Releasing

1. Change the code and add or update a test.
2. `bun run check` (typecheck, tests, build, secret scan, and a check that `dist/` is committed and current).
3. Bump `version` in package.json, commit and push `main`. Wait for its CI run to pass (`gh run watch`), and only then `git tag vX.Y.Z && git push origin vX.Y.Z`: v3.5.0 was tagged first, and six of its own tests failed on GitHub only.

The weekly security sweep moves every project to the newest tag and runs that project's full check before merging. A breaking change gets a major version, and the sweep reports majors to me instead of merging them.

## Rules for this repo

- No project-specific code. Anything that names a site, a brand or a page belongs in that project.
- No barrels. Every export path points at the module that defines it.
- `dist/` is committed so a GitHub install works without a build step. CI fails if it's stale.

CI budget (1.33.0+): `site-kit ci-budget` fails a workflow that would spend the GitHub Free allowance shared by every private repo (2,000 Actions minutes and 500 MB of artifact storage a month, blocked rather than billed at a $0 budget). A workflow that runs on `push` needs `paths-ignore` and may not install browsers or use a matrix: those go in a `pull_request` or `workflow_dispatch` workflow. Every `actions/upload-artifact` step needs `if: failure()` and `retention-days` of 1 to 7. From 1.34.0, every `.github/dependabot.yml` entry needs `rebase-strategy: disabled`: otherwise Dependabot rebases its open PRs on every push to main, and each rebase reruns CI. Run it in `lint`, after `site-kit secrets`.
