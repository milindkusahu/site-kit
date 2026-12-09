import type { Download, Page } from "@playwright/test";
import type { ImageFormat } from "../image/formats.ts";
export type SavedFile = {
    readonly name: string;
    /** "zip" for an archive, an image format, or null for anything else. */
    readonly format: ImageFormat | "zip" | null;
    /** Stored pixel size, before any EXIF rotation. Images only. */
    readonly width?: number;
    readonly height?: number;
    /** Files inside an archive. ZIP only. */
    readonly entries?: number;
};
export declare function describeFile(name: string, bytes: Uint8Array): SavedFile;
export declare function describeDownload(download: Download): Promise<SavedFile>;
/** Runs `action` (a click, a key press) and describes the file it downloads. */
export declare function saved(page: Page, action: () => Promise<unknown>): Promise<SavedFile>;
