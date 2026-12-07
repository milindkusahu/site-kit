import { describe, expect, it } from "vitest";
import { sampleOf, verdict } from "../checks/cwv-verdict.mjs";

const budget = { cls: 0.05, lcp: 4000, tbt: 800 };
const lhr = (fcp, lcp, extra = {}) => ({ audits: { "first-contentful-paint": { numericValue: fcp }, "largest-contentful-paint": { numericValue: lcp }, "cumulative-layout-shift": { numericValue: 0 }, "total-blocking-time": { numericValue: 20 } }, ...extra });

describe("cwv verdict", () => {
  it("fails a run Lighthouse could not measure instead of passing it with zeros", () => {
    const s = sampleOf({ audits: {}, runtimeError: { code: "ERRORED_DOCUMENT_REQUEST", message: "Status code: 404" } });
    expect(verdict([s], budget)).toEqual({ failed: true, over: ["not measured"], reason: "ERRORED_DOCUMENT_REQUEST: Status code: 404" });
  });

  it("fails a run with no first paint", () => {
    expect(verdict([sampleOf(lhr(0, 0))], budget).reason).toBe("no first paint measured");
  });

  it("passes a measured page under budget and fails one over it", () => {
    expect(verdict([sampleOf(lhr(800, 1000)), sampleOf(lhr(900, 1100)), sampleOf(lhr(850, 1050))], budget)).toMatchObject({ failed: false, over: [] });
    expect(verdict([sampleOf(lhr(800, 5000))], budget)).toMatchObject({ failed: true, over: ["LCP"] });
  });
});
