import { describe, expect, it } from "vitest";
import { triggersOnPush, workflowProblems } from "../checks/ci-budget.mjs";

const head = (on) => `name: CI\n${on}\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: bun run lint\n`;
const pushIgnoring = `on:\n  pull_request:\n  push:\n    branches: [main]\n    paths-ignore: ["docs/**", "**/*.md"]\n  workflow_dispatch:`;
const upload = (extra) => `      - name: Upload evidence\n${extra}        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2\n        with:\n          name: evidence\n          path: playwright-report/\n`;

describe("triggersOnPush", () => {
  it("reads the block, list and single-word spellings of on:", () => {
    expect(triggersOnPush(head(pushIgnoring))).toBe(true);
    expect(triggersOnPush(head("on: [push, pull_request]"))).toBe(true);
    expect(triggersOnPush(head("on: pull_request"))).toBe(false);
    expect(triggersOnPush(head("on:\n  pull_request:\n  workflow_dispatch:"))).toBe(false);
  });
});

describe("workflowProblems", () => {
  it("passes the lean push workflow", () => {
    expect(workflowProblems(head(pushIgnoring))).toEqual([]);
  });

  it("fails a push trigger without paths-ignore", () => {
    const problems = workflowProblems(head("on:\n  pull_request:\n  push:\n    branches: [main]"));
    expect(problems.map((p) => p.message).join()).toMatch(/paths-ignore/);
  });

  it("fails a browser install and a matrix on push, and allows both on pull_request", () => {
    const heavy = (on) => `${head(on)}      - run: bunx playwright install --with-deps chromium\n  e2e:\n    strategy:\n      matrix:\n        browser: [chromium, webkit]\n`;
    expect(workflowProblems(heavy(pushIgnoring))).toHaveLength(2);
    expect(workflowProblems(heavy("on:\n  pull_request:\n  workflow_dispatch:"))).toEqual([]);
  });

  it("fails an upload kept 90 days on every run, the 2026-12-05 template", () => {
    const text = `${head("on: pull_request")}${upload("        if: always()\n")}`;
    const messages = workflowProblems(text).map((p) => p.message).join("\n");
    expect(messages).toMatch(/retention-days/);
    expect(messages).toMatch(/only on failure/);
  });

  it("passes an upload on failure kept 3 days, and fails one kept 30", () => {
    const step = (days) => `${head("on: pull_request")}${upload("        if: failure()\n")}          retention-days: ${days}\n`;
    expect(workflowProblems(step(3))).toEqual([]);
    expect(workflowProblems(step(30)).map((p) => p.message).join()).toMatch(/retention-days/);
  });

  it("reads the upload step's own keys, not the next step's", () => {
    const text = `${head("on: pull_request")}${upload("")}      - if: failure()\n        run: echo later\n        with:\n          retention-days: 3\n`;
    expect(workflowProblems(text)).toHaveLength(2);
  });
});

describe("workflowProblems, step keys on the dash line", () => {
  it("reads `- if: failure()` written on the step's first line (quickvideocutter_com)", () => {
    const text = `${head("on: pull_request")}      - if: failure()\n        uses: actions/upload-artifact@v4\n        with:\n          name: report\n          path: test-results/\n          retention-days: 7\n`;
    expect(workflowProblems(text)).toEqual([]);
  });
});

describe("dependabotProblems", () => {
  const entry = (extra) => `  - package-ecosystem: bun\n    directory: /\n    schedule:\n      interval: monthly\n${extra}`;
  it("fails an update entry that lets Dependabot rebase its PRs on every push (2026-12-05: about 700 minutes in a day)", async () => {
    const { dependabotProblems } = await import("../checks/ci-budget.mjs");
    const problems = dependabotProblems(`version: 2\nupdates:\n${entry("")}${entry("    rebase-strategy: disabled\n")}`);
    expect(problems).toHaveLength(1);
    expect(problems[0]?.message).toMatch(/rebase-strategy: disabled/);
    expect(problems[0]?.line).toBe(3);
  });

  it("passes when every entry has rebasing off", async () => {
    const { dependabotProblems } = await import("../checks/ci-budget.mjs");
    expect(dependabotProblems(`version: 2\nupdates:\n${entry("    rebase-strategy: disabled\n")}`)).toEqual([]);
  });
});
