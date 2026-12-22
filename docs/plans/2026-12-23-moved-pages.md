# Audit rules for pages moved from a live site

Settled by Milind on 2026-12-23 for gcamapk_io, a WordPress migration: "this site is different from what we build from scratch, what we have is live site, we need it here, there should not be any question".

**Built 2026-12-23** in site-kit 3.4.0, all of it.

## Problem

The audit holds a moved page to rules made for pages written from a brief. On gcamapk_io 1,240 failures say a translation is unplanned, and most of the 256 left on the English pages ask for text or pictures the live site never had.

## Change

1. **Translations.** `checkPlanned` (`checks/audit/index.mjs`) maps `/<lang>/<slug>/` to its planned page before `plan/unplanned-page` and `plan/brief-missing`. Use the page's own `hreflang` links to find the English page, not a guess from the path. A translation whose English page is unplanned still fails. Decide with a test which brief rules run on a translation: English words can't be matched there.
2. **Moved pages.** A page in `docs/silo.json` may carry `"moved": { "from": "<saved page>", "on": "<date>" }`. The plan check fails it unless the saved page exists in the repo, so a new page can't claim it. For a moved page the audit skips the rules that need new text or pictures: `content/question`, `content/howto-image`, `content/images`, `content/own-image`, `content/original-data`, `content/entity`, `content/entity-depth`, `content/main-subject`, `content/depth`, `content/stock-phrase`, `content/paragraph-length`.
3. **Download tables.** Rows of a table of files (each row with its download link) don't count as copy in `content/tool-length`.

Unchanged for every page: links, redirects, canonicals, hreflang, schema, titles, alt text, image formats, security headers, Core Web Vitals. `content/serp-term`, `content/ai-fanout` and `content/ai-keyword` stay as they are: Milind decides later.

## Done when

Each change has a test that fails without it, a site without `moved` gets the same audit result as before, `bun run check` passes, a new tag is out, and gcamapk_io runs it with its moved pages marked.
