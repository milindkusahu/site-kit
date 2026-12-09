// What a download really holds: read from the saved bytes, never from the file name.

import { readFile } from "node:fs/promises";
import type { Download, Page } from "@playwright/test";
import type { ImageFormat } from "../image/formats.ts";
import { headerFormat, headerSize } from "../image/header.ts";
import { zipEntryCount } from "../image/zip.ts";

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

export function describeFile(name: string, bytes: Uint8Array): SavedFile {
  const entries = zipEntryCount(bytes);
  if (entries !== null) return { name, format: "zip", entries };
  const format = headerFormat(bytes);
  const size = format ? headerSize(bytes) : null;
  return size ? { name, format, ...size } : { name, format };
}

export async function describeDownload(download: Download): Promise<SavedFile> {
  const bytes = new Uint8Array(await readFile(await download.path()));
  return describeFile(download.suggestedFilename(), bytes);
}

/** Runs `action` (a click, a key press) and describes the file it downloads. */
export async function saved(page: Page, action: () => Promise<unknown>): Promise<SavedFile> {
  const [download] = await Promise.all([page.waitForEvent("download"), action()]);
  return describeDownload(download);
}
