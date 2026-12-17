import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { headerOptions, loadConfig } from "../bin/config.mjs";
import { headersFile } from "../headers/security.mjs";
import { brandImages } from "./icons.mjs";

const root = process.cwd();
const config = loadConfig(root);
const { SITE } = await import(pathToFileURL(path.join(root, config.siteFile)).href);

function readMark(rel) {
  if (!rel) return null;
  const file = path.join(root, rel);
  if (!existsSync(file)) throw new Error(`site-kit.config.json names ${rel} as a brand file, but it does not exist.`);
  return readFileSync(file, "utf8");
}

const images = await brandImages(SITE, { mark: readMark(config.icon), mark16: readMark(config.icon16), iconApp: readMark(config.iconApp), ogCard: readMark(config.ogCard) });
for (const { file, data } of images) {
  const target = path.join(root, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, data);
}
copyFileSync(fileURLToPath(new URL("./sw.js", import.meta.url)), path.join(root, "public", "sw.js"));
const extra = ["public/sw.js"];
if (config.headersFile) {
  writeFileSync(path.join(root, config.headersFile), headersFile(headerOptions(config)));
  extra.push(config.headersFile);
}
process.stdout.write(`Assets: ${images.length} images (icons, favicon, OG card${config.icon ? `, from ${config.icon}` : ""}${config.ogCard ? ` and ${config.ogCard}` : ""}) and ${extra.join(", ")} written.\n`);
