export const MAX_RETENTION_DAYS: number;
export function triggersOnPush(text: string): boolean;
export function workflowProblems(text: string): { line: number; message: string }[];
export function scanWorkflows(root: string): { file: string; line: number; message: string }[];
export function dependabotProblems(text: string): { line: number; message: string }[];
