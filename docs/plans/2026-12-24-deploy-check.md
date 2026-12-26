# The deploy check: every deploy is compared with the live site, and recorded

Part 3 of Milind's plan of 2026-12-24 to build every page now and publish a few each week (claude-workflow, `docs/plans/2026-12-24-build-now-publish-weekly.md`, "3. The rules" and the lines marked **[3]** under "What can go wrong"). Parts 1 (held pages, site-kit 3.5.0) and 2 (the weekly publisher, `publish.mjs` in claude-workflow 1.24.0) are built. The publisher can't run on a site without this part: it reads the record this command writes.

**Built 2026-12-24, released as `v3.6.0`** (the tag is on `4ccddb4`, which is on `main`; `v3.7.0` and `v3.7.1` followed). The product-judge's fourth run said "fix first" with no high finding (2 medium, 4 low: `verify/evidence/product-judge-step-deploy-check.json`). All six were fixed before the tag, the last four in `4ccddb4`, each with a test seen red on the old code (`verify/evidence/test-proof-deploy-*.json`). The tag was made without the fresh judge run and the fresh reviewer for the final code that were planned: the verdicts on file are the judge's round 4 on `d95b8e8` and the reviewer's approval before it. That re-check is what `docs/OPEN-ITEMS.md` item 14 still asks for. Items 11 to 13 there hold what a release can't prove (a real deploy, each site's script, Windows).

Proof so far (`checks/deploy/`, README "The deploy check"): 75 tests in the two deploy files, each rule broken in turn to see a test fail (86 of 87 changes caught; the 87th, `git tag` without `-a`, writes the same annotated tag). On squarefitimage.com (a clone at `origin/main`, built, against the live site): unchanged it passes ("21 address(es), 0 new; all 21 live address(es) are built or redirected; all 4 live code(s) are in the build"), with `dist/3000x3000` and `dist/about` deleted it refuses and names both, and with the tag ID taken out of the built files it refuses and names it. Read-only runs from the folders of nonogramstoday.com and morsecodeconvert.com pass; from gcamapk_io's folder the run reports no dropped address and no cap, only its uncommitted files and one verification code the live WordPress page has and the build lacks. The product-judge passed unchanged builds of five live sites from temporary clones.

Added while building, each from a real run:

- **HEAD is checked before the deploy too.** `deploy-record` refuses a dirty tree or an unpushed commit, but by then the site is live. `deploy-check` asks the same question first (not with `SITE_KIT_PUBLISHER=1`).
- **In a static build the files decide.** The first proof run passed with a page folder deleted, because the build's stale sitemap still listed it. Now the page's file must exist; the build's sitemap counts only where a Worker renders the pages.
- **A page's own trailing-slash rule is not a redirect.** `/page /page/ 301` (what `site-kit redirects` writes) would otherwise excuse every missing page.
- **`--first-deploy` can't be left in a script.** It is refused when the live site has a sitemap with addresses, or the plan's release 1 has a `liveOn`.
- **The live sitemap of a site before its move.** gcamapk.io answers `/sitemap.xml` with a redirect to its home page, and its index names child sitemaps that do the same. The sitemap `robots.txt` names is read then, and a child that is a 404 or a page lists nothing and is named in the result. A child that fails (a 5xx) still stops the check.
- **The tag is on the commit that was deployed.** The product-judge ran `deploy-record` again by hand after another commit, as its own message said to, and the tag landed on a commit that was never deployed. Now `deploy-check` notes the commit it passed inside `.git`, and `deploy-record` tags that one, refuses without a note, and refuses when Cloudflare's deployment isn't the one that followed the check: made before it or more than 30 minutes after it, a rollback, a second version for a check already recorded, or a version the tag on `origin` already names on another commit (two machines), or made after `HEAD` had moved off the checked commit. A dirty tree or an unpushed commit never passes the check, so it never gets a tag.
- **A rule from an address to itself is no redirect, as a pattern too.** `/* /:splat/ 301` excused every dropped page (found by the edge pass, reproduced with the command).
- **A site its plan calls live that answers with no sitemap is refused,** not taken for the launch; `/sitemap-index.xml` and `/sitemap_index.xml` are tried on the live site as well.
- **The `live` tag on `origin` means the site has launched:** no launch exemption and no `--first-deploy` from then on. Before that, the flag is refused when the address answers with the site's own home page, and a parked domain can launch with it.
- **A request gets 30 seconds and is then ended, dropped pages come as one problem,** and the refusal for a site that doesn't answer says how the launch is run (the flag can't ride on the script's call).
- **In the publisher's checkout `deploy-record` never fails.** The publisher reads a failed deploy line as a failed deploy, and the site is live by then.

## Why it is a site-kit command

`guard-deploy.mjs` is a Claude hook. Milind's own terminal never meets it, and it reads `dist` before `cf:deploy` rebuilds it. So the check is a command inside the site's `cf:deploy`, after its build, where every deploy passes it: a session's, Milind's by hand, and the publisher's.

## What to build

Two commands, used as `"cf:deploy": "bun run build && site-kit deploy-check https://<domain> && <the deploy> && site-kit deploy-record"`.

**`site-kit deploy-check https://<domain> [--dist <folder>]`** compares the built folder with the live site and refuses the deploy (exit 1, one line per problem) when:

1. the build adds more than `RELEASE_CAP` addresses (`checks/plan/macro.mjs`). The launch is exempt: the live site answers with no sitemap, or the plan's release 1 has no `liveOn`;
2. the build adds an address that isn't in a release with a `liveOn` (an unplanned page, or a held page that got out). On a site without a release plan this rule is skipped;
3. an address in the live sitemap is missing from the build and `_redirects` doesn't redirect it. This is the deploy from a folder that hasn't pulled the newest `liveOn`: without the check, last week's batch goes back to 404;
4. the live home page has an Analytics, ads or verification code that no built text file has (`GTM-…`, `G-…`, `ca-pub-…`, and the `google-site-verification`, `msvalidate.01`, `yandex-verification`, `p:domain_verify` and `facebook-domain-verification` meta tags). photoresizerr_com had no `.env.production` on the Mac on 2026-12-24: its build held 0 of the 4 codes on the live page.

It reads the live sitemap as the audit does (`/sitemap.xml`, one level of index). When the live site can't be read at all it refuses, with a `--first-deploy` flag for the launch only.

**`site-kit deploy-record`** runs after a deploy that succeeded. It asks Cloudflare which version is live (`wrangler deployments status --json`, the one entry of `versions`), writes an annotated git tag `live` on `HEAD`, and pushes it with force. The tag's message is exactly what the publisher reads (`tagMessage` and `versionInTag` in claude-workflow `plugins/workflow/scripts/publish-plan.mjs`):

```
live

cloudflare-version: <version id>
recorded: <ISO time>
by: deploy
```

The publisher builds from that tag, stops when Cloudflare serves another version than the tag names, and after its own batch writes the new version into the same tag on the same commit.

## What can go wrong

- **`HEAD` isn't what was deployed.** The folder has uncommitted changes, or commits that aren't pushed. The tag would name a commit that differs from the live site, and the publisher would build something else next week. `deploy-record` refuses to tag a dirty tree or an unpushed commit, and says: commit, push, deploy again. Test: a dirty tree, and a commit ahead of `origin/main`.
- **The publisher's own checkout runs this too.** It deploys with the site's `cf:deploy` minus the build, so `deploy-check` and `deploy-record` run there, on a detached `HEAD` at the `live` commit with `docs/` taken from main. `deploy-record` must not refuse that tree for being "dirty": the publisher sets `SITE_KIT_PUBLISHER=1`, and then `deploy-record` only prints the version and leaves the tag to the publisher. Test: with the variable set, no tag is written.
- **A gradual deployment** has two versions live. `deploy-record` refuses to write a tag and says so.
- **The deploy worked and the record didn't** (no network for the push). The site is live and the tag is old, so the publisher stops with "a deploy by hand". Running `site-kit deploy-record` again by hand fixes it; the message of the failed run says that.
- **The live sitemap lists an address the site answers 404 for** (a page removed on purpose months ago, still cached). Rule 3 would refuse every deploy. The refusal names the address and the way out: a redirect in `_redirects`, never a flag.
- **A site with translations adds many addresses at once.** Each counts toward the cap, as in `site-kit plan`.
- **A site moved from another platform (gcamapk_io)** deploys hundreds of addresses on its cutover day, all of them already live at the old host. Addresses in the plan's `liveFrom` list never count as new, so rule 1 passes.
- **Windows.** The commands are Node and run on both machines; the push of the tag needs the same git login the site's own push uses.
- **A site whose deploy is a wrapper** (`scripts/wrangler-with-env.ts` on quickvideocutter_com and photoresizerr_com). The two commands sit around the wrapper and don't care what it is.

## Proof

Unit tests for each rule and each line above, then one site: `cf:deploy --dry-run`-style run of `deploy-check` against the live squarefitimage.com from its own folder (it must pass with no changes), and the same with one page deleted from `dist` (it must refuse and name the page). `deploy-record` is proved on the first real deploy Milind asks for: the tag appears on GitHub with the version `wrangler deployments status` shows.

## After it ships

Each site's `cf:deploy` gets the two commands when it adopts held pages (claude-workflow's plan, "Adopting held pages in a site"), and the Astro template has them since claude-workflow 1.37.0 (its plan `docs/plans/2026-12-24-deploy-check-in-templates.md`). A session start there also names a site on 3.6.0 or later whose deploy script lacks either command, so a site gets them at its next session, held pages or not.

## Where the work is

On `main` since 2026-12-24, released as `v3.6.0`: the two commands (`checks/deploy/`), their tests and the README section "The deploy check". The branch `deploy-check` is merged into `main` and holds nothing more.
