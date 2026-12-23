export type ReleasePlan = {
  pages?: { path: string; release?: number; translations?: string[]; names?: string[]; files?: string[]; translationOf?: string; parent?: string }[];
  releases?: { n: number; liveOn?: string }[];
  releaseEvery?: number;
  liveFrom?: string[];
  liveAddresses?: string[];
};
export function heldPaths(plan: ReleasePlan | null | undefined): Set<string>;
export function heldNames(plan: ReleasePlan | null | undefined): { path: string; name: string }[];
export function releaseDates(plan: ReleasePlan | null | undefined): Record<string, string>;
export function lockAddresses(lock: unknown): string[];
export function heldFiles(plan: ReleasePlan | null | undefined): { path: string; file: string }[];
