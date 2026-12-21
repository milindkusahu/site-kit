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
export declare const TOUCH_LIMITS: {
    readonly minSize: 44;
    readonly sliderMinWidth: 240;
    readonly minGap: 8;
};
/**
 * Runs inside the page (pass it to `page.evaluate`), so it uses nothing from outside its own body.
 * Exported for tools that drive their own Playwright copy, such as the workflow plugin's design-audit and flow-walk.
 */
export declare function touchProblemsInPage(options?: TouchOptions): TouchProblem[];
/** Every control in `main` too small, too close or badly labelled for a thumb. Run it at 360 x 663, Milind's phone. */
export declare function touchTargets(page: Page, options?: TouchOptions): Promise<TouchProblem[]>;
