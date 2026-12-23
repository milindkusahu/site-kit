import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// Every temporary folder a held-pages test makes is removed after its file, also when a test failed (test/setup-tmp.mjs).
const made = [];

export function tmp(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}

export function removeTmp() {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
}
