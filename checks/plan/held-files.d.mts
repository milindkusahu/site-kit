import type { ReleasePlan } from "./held.mjs";
export const HELD_FILE: string;
export const RELEASES_FILE: string;
export function readReleasePlan(root: string, options?: { file?: string }): (ReleasePlan & { source: "silo" | "releases" }) | null;
export function writeHeldFile(root: string, plan?: ReleasePlan | null): string[];
export function heldFileProblem(root: string): string | null;
