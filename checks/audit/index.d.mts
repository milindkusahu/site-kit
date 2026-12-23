export type AuditProblem = { rule: string; url: string; message: string };
export function runAudit(base: string, options?: { launch?: boolean; root?: string; held?: "include"; dist?: string; releasePlan?: object; maxFileBytes?: number }): Promise<{ problems: AuditProblem[]; pages: number; notes: string[] }>;
export function formatProblems(problems: AuditProblem[]): string;
export const CONTENT_TYPES: Set<string>;
