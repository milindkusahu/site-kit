# Autopilot digest

Written 2026-12-26 by `judgement.mjs digest`. Scripts are in `~/claude-workflow/plugins/workflow/scripts/`.

## Waiting for you (0)

Open each one, choose, then `judgement.mjs answer <id> --pick <option> --amend "<changes>" --note "<your words>"`.

Nothing.

## Decided by the judges, not yet reviewed (0)

Veto one with `judgement.mjs veto <id> --pick "<yours>" --note "<why>"`. When you have read them all, run `judgement.mjs reviewed`: the rest count as agreed. Unread decisions never count.

Nothing.

## Decided for you (1)

UI decisions Claude made from the visitor's side in the last 14 days. Nothing to do; veto one only if you want to.

- `2026-12-26-scope-1` CI on main is red on Node 22: three deploy-check tests count two idle connections that Node 22's fetch pool opens after a timed-out request. Which way does site-kit get green?: **A. Tests measure the requests' connections, plus a process-ends test**. The evidence file (sections 2 and 3) shows the code already does what the test names promise: the request that timed out has its connection closed within 5 ms of the limit on Node 22 and 26, and the real command ends 5 ms after the refusal on both. What fails is the test counting two idle pool connections that carried no request. A fixes the measurement and adds a test that runs on GitHub's Linux Node 22 and requires the process to end by itself, which is the real promise. That is stricter than before, not a flag, exception or lower threshold, so it is not on the autonomy.json never list; the mutant proof (remove the signal, tests go red) keeps it honest. B waits for the pool's own idle timeout (the plan's rule against a longer wait; it makes each test 3 to 4 s slower and checks nothing about our code). C rewrites a request path that passed four product-judge rounds and that every deploy uses, to fix a test artifact, needs a release, and adds code (decoding, redirects, TLS) with no visitor or deploy gain (TASTE: nothing spent that nobody needs, KISS). Note for the builder: step 3 of the plan (the SIGKILL test in batches.test.mjs) still needs its own 20-run check, and the plan's step 2 wording should be updated to say the cause was the test's measurement. See: verify/evidence/2026-12-26-ci-red-node22.md.

## Paid data

Estimated DataForSEO spend recorded by the judges in this project: about $0.00.
