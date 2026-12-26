export type ParityProblem = { kind: string; page: string; message: string };
export type ParityResult = { from: string; snapshot: string; pages: number; equal: number; passing: number; accepted: number; open: number; later: number; redirected: string[]; newPages: string[]; newControls: Record<string, Record<string, number>> };
export function runParity(base: string, options?: { root?: string; live?: boolean }): Promise<{ problems: ParityProblem[]; summary: string; notes: string[]; result: ParityResult | null } | null>;
export function formatParity(problems: ParityProblem[], max?: number): string;
export function movedFrom(root: string): string | null;
export function cutoverProblem(root: string, now?: number): string | null;
