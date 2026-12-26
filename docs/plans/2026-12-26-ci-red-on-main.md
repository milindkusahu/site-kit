# CI on main is red: four tests fail on GitHub's Linux runner

Not built yet. Written 2026-12-26 by a claude-workflow session that found it while proving that a job GitHub never
started isn't a red CI (claude-workflow, `docs/plans/2026-12-25-autopilot-finishes-faster.md`, part 3). This one is a
real failure: the jobs started and tests failed. No code was changed here; this file is the hand-over.

## What is red

`ci` on `main` (ubuntu-latest, Node 22, `bun run check`) has failed twice in a row. The run before them was green.

- Run 51637069220, commit 4ccddb4 "Deploy check: the last four findings of the product-judge's fourth run"
  (2026-12-24 17:44 UTC): three tests fail.
- Run 51647451952, commit 3f90798 "The audit reads Indonesian pages with Indonesian words (3.7.0)"
  (2026-12-24 18:51 UTC): the same three, and a fourth.

The three, all in `test/deploy-check.test.mjs`, "a live site that never answers, or never finishes":

- "is refused when the time limit of a request is over, and the request is ended, so the command can end" (line 483)
- "asks the home page and the sitemap at the same time: a site that hangs everywhere costs one time limit" (line 501)
- "is refused when a sitemap starts and never finishes" (line 517)

Each fails on the same check, `expect(await ended(hanging)).toBe(0)`, with "expected 2 to be +0": one second after the
time limit, the test server still counts two open connections. So on that runner the timed-out requests are not
ended, which is what the test's name promises ("so the command can end").

The fourth, only in the second run: `test/batches.test.mjs` line 242, "a run that is killed > leaves the project
untouched on SIGKILL, and the next run isn't blocked by the dead run's lock", `expect(await gone(orphan)).toBe(true)`
got false. It passed in the first red run, so it may depend on timing.

## What isn't known yet

Why they pass on the Mac and fail there. The Mac runs Node 26.13.1 and CI runs Node 22, so the first thing to try is
the same tests on Node 22. Not looked into: how the request is cancelled (whether the socket is destroyed or only the fetch is aborted), and keep-alive on Linux. Don't
guess: reproduce first.

## Steps

1. Reproduce. `gh run view 51647451952 --log-failed` shows the four failures. Then make them fail on this machine:
   the same Node as CI (`node-version: 22`), or the test run in a Linux container. If the three only fail on Linux,
   log what holds the two connections open (the server's `connection` and `close` events, the client's socket) in the
   failing run before changing code.
2. Fix the cause in `checks/deploy/`, in the smallest change: a request that ran out of time is ended, on every
   system, and the test stays as the regression test (`test-proof.mjs`: red on the old code, green twice).
3. The SIGKILL test: run it 20 times on the same Node. If it fails sometimes, find what it waits on (`gone(orphan)`
   polls for the dead run's server) and fix the wait or the code, never the assertion.
4. `bun run check`, then a release tag only if `checks/` changed, then the first green run of `ci` on `main`.

Done when `ci` on `main` is green on a commit that holds the fix, and this file's first lines say "Built".

## What can go wrong

- **The fix makes the test pass and the command still hangs.** The test's point is that `site-kit deploy-check` ends
  when a site never answers. Prove it with the command itself against a server that never answers, on the system
  where the test failed, and time it.
- **A longer wait hides it.** Raising the test's wait from one second until it passes on the runner changes nothing
  for a real deploy. A wait is changed only when the logs show the connections do close, later.
- **It is red for a month with nobody looking.** Session start in this repo names a red `ci` on `main`, and the Stop
  hook holds a session on it, so the next session here starts with this plan.
- **A release goes out while `main` is red.** Sites install site-kit by tag. No new tag until `ci` is green.
