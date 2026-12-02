import type { Page } from "@playwright/test";
export type UnevenOptions = {
    readonly tolerance?: number;
};
export type UnevenRow = {
    readonly selector: string;
    readonly heights: readonly number[];
};
export declare function unevenSiblings(page: Page, { tolerance }?: UnevenOptions): Promise<UnevenRow[]>;
