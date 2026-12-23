# Held pages: build everything now, publish it later

Asked for by Milind on 2026-12-23 and 24: every page of a site gets built and checked now, and later releases go live a few pages at a time ("build everything then slowly live each pages").

The whole plan, the publisher included, is in claude-workflow: `docs/plans/2026-12-24-build-now-publish-weekly.md`. This is the site-kit part.

**Built 2026-12-24** in site-kit 3.5.0. How it works and how a site adopts it: README, "Held pages". A site that hasn't adopted gets the same findings as with 3.4.3.

Reviewed five times by an agent that didn't build it, four of them by Fable 5.2, which broke 144 rules on purpose along the way. What that found became tests (`test/held-*.test.mjs`, `test/audit-held.test.mjs`, `test/batches.test.mjs`).

Still open: item 9 in `docs/OPEN-ITEMS.md`.
