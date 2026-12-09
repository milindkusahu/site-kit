// What a download really holds: read from the saved bytes, never from the file name.
import { readFile } from "node:fs/promises";
import { headerFormat, headerSize } from "../image/header.js";
import { zipEntryCount } from "../image/zip.js";
export function describeFile(name, bytes) {
    const entries = zipEntryCount(bytes);
    if (entries !== null)
        return { name, format: "zip", entries };
    const format = headerFormat(bytes);
    const size = format ? headerSize(bytes) : null;
    return size ? { name, format, ...size } : { name, format };
}
export async function describeDownload(download) {
    const bytes = new Uint8Array(await readFile(await download.path()));
    return describeFile(download.suggestedFilename(), bytes);
}
/** Runs `action` (a click, a key press) and describes the file it downloads. */
export async function saved(page, action) {
    const [download] = await Promise.all([page.waitForEvent("download"), action()]);
    return describeDownload(download);
}
