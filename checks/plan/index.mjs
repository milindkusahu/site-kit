import { checkBriefs } from "./briefs.mjs";
import { checkConsolidated, checkDesignDecisions, checkReferences } from "./design.mjs";
import { heldFileProblem } from "./held-files.mjs";
import { checkMacroBriefs, checkMacroSilo } from "./macro.mjs";
import { checkMove } from "./move.mjs";
import { checkAdoptedPlan, checkHeldBuild, checkRegistryUse } from "./release-plan.mjs";
import { checkAiAnswers, checkCompetitors, checkInventory } from "./research.mjs";
import { checkSilo } from "./silo.mjs";
import { checkStrayResearch } from "./stray.mjs";
import { checkTextLimits } from "./text-limits.mjs";
import { createContext, tickedStages } from "./util.mjs";

export const STAGES = ["research", "silo plan", "design references", "design directions", "design consolidated", "page briefs"];

export function runPlanChecks(root) {
  const ctx = createContext(root);
  ctx.summary = [];
  const ticked = tickedStages(ctx);
  const on = (s) => ticked.has(s);
  const inventory = checkInventory(ctx, on("research"));
  const competitors = checkCompetitors(ctx, on("research"));
  checkAiAnswers(ctx, on("research"));
  checkStrayResearch(ctx, inventory);
  const silo = checkSilo(ctx, on("silo plan"), inventory, competitors);
  checkMacroSilo(ctx, silo);
  const release = checkAdoptedPlan(ctx);
  checkHeldBuild(ctx);
  checkMove(ctx);
  checkRegistryUse(ctx);
  const stale = release ? heldFileProblem(root) : null;
  if (stale) ctx.fail("held", "src/lib/seo/held.json", stale);
  checkReferences(ctx, on("design references"));
  checkDesignDecisions(ctx, on("design directions"));
  checkConsolidated(ctx, on("design consolidated"));
  const briefs = checkBriefs(ctx, on("page briefs"), silo);
  checkMacroBriefs(ctx, silo, briefs);
  checkTextLimits(ctx, briefs);
  for (const [i, stage] of STAGES.entries()) {
    const earlier = STAGES.slice(0, i).filter((s) => !on(s));
    if (on(stage) && earlier.length > 0) ctx.fail("order", "docs/PROGRESS.md", `"${stage}" is ticked before ${earlier.join(", ")}.`);
  }
  return { problems: ctx.problems, summary: ctx.summary, ticked: [...ticked] };
}
