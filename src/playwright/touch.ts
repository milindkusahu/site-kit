import type { Page } from "@playwright/test";

/**
 * Thumb-sized controls on a phone (Milind, 2026-12-16, internzap_in on a 360 x 663 phone: "Don't you think it's too small? ... keep mobile friendly").
 * A zoom slider 54 px wide, 32 px chips and labels with their icon on a line of their own passed every judge that ran at 390 px.
 */
export type TouchOptions = {
  /** Where to look. Default: `main`, else the whole body. */
  readonly scope?: string;
  readonly minSize?: number;
  readonly sliderMinWidth?: number;
  readonly minGap?: number;
};

export type TouchRule = "small" | "slider" | "crowded" | "icon-wraps";

export type TouchProblem = {
  readonly rule: TouchRule;
  readonly detail: string;
};

export const TOUCH_LIMITS = { minSize: 44, sliderMinWidth: 240, minGap: 8 } as const;

/**
 * Runs inside the page (pass it to `page.evaluate`), so it uses nothing from outside its own body.
 * Exported for tools that drive their own Playwright copy, such as the workflow plugin's design-audit and flow-walk.
 */
export function touchProblemsInPage(options: TouchOptions = {}): TouchProblem[] {
  const minSize = options.minSize ?? 44;
  const sliderMinWidth = options.sliderMinWidth ?? 240;
  const minGap = options.minGap ?? 8;
  const area = (options.scope ? document.querySelector(options.scope) : null) ?? document.querySelector("main") ?? document.body;
  const CONTROL =
    "button, a[href], [role=button], [role=link], [role=tab], [role=option], [role=radio], [role=checkbox], [role=switch], [role=menuitem], summary, select, textarea, label[for], input:not([type=hidden]):not([type=radio]):not([type=checkbox]):not([type=file])";
  const shown = (el: Element): boolean => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return box.width > 1 && box.height > 1 && style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0;
  };
  const hidden = (el: Element): boolean => el.closest("[inert], [aria-hidden=true], [hidden], dialog:not([open])") !== null;
  const labelForChoice = (el: Element): boolean => {
    const target = document.getElementById(el.getAttribute("for") ?? "");
    return target !== null && target.matches("input[type=radio], input[type=checkbox]");
  };
  const inText = (el: Element): boolean => el.tagName === "A" && getComputedStyle(el).display === "inline";
  const counts = (el: Element): boolean => shown(el) && !hidden(el) && !inText(el) && (!el.matches("label[for]") || labelForChoice(el));
  const all = Array.from(area.querySelectorAll(CONTROL)).filter(counts);
  const targets = all.filter((el) => !all.some((other) => other !== el && other.contains(el)));
  const name = (el: Element): string => {
    const text = (el.getAttribute("aria-label") ?? (el instanceof HTMLInputElement ? el.placeholder || el.name : "") ?? "") || (el.textContent ?? "");
    const words = text.replace(/\s+/g, " ").trim().slice(0, 30);
    const box = el.getBoundingClientRect();
    return `${words || el.id || el.tagName.toLowerCase()} (${Math.round(box.width)} x ${Math.round(box.height)} px)`;
  };
  const problems: TouchProblem[] = [];
  for (const el of targets) {
    const box = el.getBoundingClientRect();
    if (el.matches("input[type=range]")) {
      if (box.width < sliderMinWidth || box.height < minSize) problems.push({ rule: "slider", detail: `slider ${name(el)}: at least ${sliderMinWidth} px wide and ${minSize} px tall to drag with a thumb` });
    } else if (box.height < minSize || box.width < minSize) {
      problems.push({ rule: "small", detail: `${name(el)}: under ${minSize} x ${minSize} px, too small for a thumb` });
    }
  }
  const gapBetween = (a: DOMRect, b: DOMRect): number => {
    const dx = Math.max(0, b.left - a.right, a.left - b.right);
    const dy = Math.max(0, b.top - a.bottom, a.top - b.bottom);
    return Math.hypot(dx, dy);
  };
  // Spacing makes up for a small target (WCAG 2.5.8). Two thumb-sized targets may touch: segmented buttons, accordion rows (internzap_in 7e38bfa, which Milind's phone passed).
  const undersized = (el: Element): boolean => {
    const box = el.getBoundingClientRect();
    return el.matches("input[type=range]") ? box.width < sliderMinWidth || box.height < minSize : box.width < minSize || box.height < minSize;
  };
  const paired = (a: Element, b: Element): boolean => [a, b].some((el) => el.matches("label[for]") && [a, b].some((o) => o.id && o.id === el.getAttribute("for")));
  for (let i = 0; i < targets.length; i++) {
    for (let j = i + 1; j < targets.length; j++) {
      const [a, b] = [targets[i] as Element, targets[j] as Element];
      const gap = gapBetween(a.getBoundingClientRect(), b.getBoundingClientRect());
      if (gap < minGap && (undersized(a) || undersized(b)) && !paired(a, b)) problems.push({ rule: "crowded", detail: `${name(a)} and ${name(b)} are ${Math.round(gap)} px apart, at least ${minGap}` });
    }
  }
  const textBox = (el: Element): DOMRect | null => {
    const range = document.createRange();
    const rects: DOMRect[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent?.trim() || n.parentElement?.closest("svg") || !n.parentElement || !shown(n.parentElement)) continue;
      range.selectNodeContents(n);
      rects.push(...Array.from(range.getClientRects()).filter((r) => r.width > 0));
    }
    if (!rects.length) return null;
    const top = Math.min(...rects.map((r) => r.top));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    return new DOMRect(0, top, 0, bottom - top);
  };
  const stacksOnPurpose = (el: Element): boolean => {
    const style = getComputedStyle(el);
    return style.display.includes("grid") || (style.display.includes("flex") && style.flexDirection.startsWith("column"));
  };
  const labelled = Array.from(area.querySelectorAll("label, legend, button, a[href], [role=button], [role=tab], summary")).filter((el) => shown(el) && !hidden(el) && !inText(el) && !stacksOnPurpose(el));
  for (const el of labelled) {
    const icon = Array.from(el.querySelectorAll("svg")).find((svg) => shown(svg) && svg.getBoundingClientRect().width <= 40);
    const text = icon ? textBox(el) : null;
    if (!icon || !text) continue;
    const r = icon.getBoundingClientRect();
    if (r.bottom <= text.top + 1 || r.top >= text.bottom - 1) problems.push({ rule: "icon-wraps", detail: `"${(el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 30)}": its icon sits on a line of its own, not beside the words` });
  }
  return problems;
}

/** Every control in `main` too small, too close or badly labelled for a thumb. Run it at 360 x 663, Milind's phone. */
export async function touchTargets(page: Page, options: TouchOptions = {}): Promise<TouchProblem[]> {
  return page.evaluate(touchProblemsInPage, options);
}
