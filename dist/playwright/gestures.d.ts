import type { Page } from "@playwright/test";
export type Point = {
    readonly x: number;
    readonly y: number;
};
export declare function swipe(page: Page, from: Point, by: Point): Promise<void>;
