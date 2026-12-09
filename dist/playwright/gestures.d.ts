import type { Page } from "@playwright/test";
export type Point = {
    readonly x: number;
    readonly y: number;
};
/** Finger gap in CSS pixels at the start and end of a pinch. Wider at the end zooms in. */
export type Spread = {
    readonly from: number;
    readonly to: number;
};
export declare function swipe(page: Page, from: Point, by: Point): Promise<void>;
/** Two fingers side by side on `center`, moving from one gap to another. */
export declare function pinch(page: Page, center: Point, spread: Spread): Promise<void>;
/**
 * Android's Back gesture: a close request when a modal dialog or an auto popover is open
 * (Escape sends the same close request in Chrome), otherwise one step back in history.
 */
export declare function androidBack(page: Page): Promise<void>;
