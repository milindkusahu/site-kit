// The pass or fail of one page and form factor, from its Lighthouse runs. A run that measured nothing (Lighthouse's
// runtimeError, or no first paint) fails: its missing numbers must never read as 0 and pass every budget.
export function sampleOf(lhr) {
  const audits = lhr?.audits ?? {};
  const value = (id) => audits[id]?.numericValue;
  const measured = !lhr?.runtimeError && typeof value("first-contentful-paint") === "number" && value("first-contentful-paint") > 0 && typeof value("largest-contentful-paint") === "number";
  return {
    measured,
    error: lhr?.runtimeError ? `${lhr.runtimeError.code}: ${lhr.runtimeError.message}` : measured ? null : "no first paint measured",
    lcp: value("largest-contentful-paint") ?? 0,
    cls: value("cumulative-layout-shift") ?? 0,
    tbt: value("total-blocking-time") ?? 0,
    fcp: value("first-contentful-paint") ?? 0,
  };
}

export function verdict(samples, budget) {
  const unmeasured = samples.filter((s) => !s.measured);
  if (unmeasured.length > 0 || samples.length === 0) return { failed: true, over: ["not measured"], reason: unmeasured[0]?.error ?? "no runs" };
  const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
  const m = { lcp: median(samples.map((s) => s.lcp)), cls: median(samples.map((s) => s.cls)), tbt: median(samples.map((s) => s.tbt)), fcp: median(samples.map((s) => s.fcp)) };
  const over = [m.cls > budget.cls && "CLS", m.lcp > budget.lcp && "LCP", m.tbt > budget.tbt && "TBT"].filter(Boolean);
  return { failed: over.length > 0, over, medians: m };
}
