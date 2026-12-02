import type { Page } from "@playwright/test";

export type UnevenOptions = {
  readonly tolerance?: number;
};

export type UnevenRow = {
  readonly selector: string;
  readonly heights: readonly number[];
};

const MIN_COLUMN_PX = 40;
const MIN_COLUMN_WIDTH_PX = 160;
const MIN_COLUMN_SHARE = 0.25;
const SAME_ROW_PX = 2;
const DEFAULT_TOLERANCE_PX = 8;

export async function unevenSiblings(page: Page, { tolerance = DEFAULT_TOLERANCE_PX }: UnevenOptions = {}): Promise<UnevenRow[]> {
  return page.evaluate(
    ({ tolerance: allowed, minColumn, minWidth, minShare, sameRow }) => {
      const describe = (el: Element): string => {
        const id = el.id ? `#${el.id}` : "";
        const classes = Array.from(el.classList).slice(0, 2).map((c) => `.${c}`).join("");
        return `${el.tagName.toLowerCase()}${id}${classes}`;
      };
      const path = (el: Element): string => {
        const parts: string[] = [];
        for (let node: Element | null = el; node && node !== document.body && parts.length < 3; node = node.parentElement) parts.unshift(describe(node));
        return parts.join(" > ");
      };
      const isRow = (style: CSSStyleDeclaration): boolean => style.display.includes("grid") || (style.display.includes("flex") && style.flexDirection.startsWith("row"));
      const shown = (el: Element): boolean => {
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        const placed = style.position !== "absolute" && style.position !== "fixed" && style.position !== "sticky";
        return placed && style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
      };
      const replaced = new Set(["img", "svg", "video", "canvas", "iframe", "picture", "object", "embed"]);
      const contentHeight = (el: Element): number => {
        const rect = el.getBoundingClientRect();
        if (el.childNodes.length === 0) return replaced.has(el.tagName.toLowerCase()) ? rect.height : 0;
        const range = document.createRange();
        range.selectNodeContents(el);
        const inner = range.getBoundingClientRect();
        const padding = Number.parseFloat(getComputedStyle(el).paddingBottom) || 0;
        return Math.max(0, inner.bottom - rect.top + padding);
      };
      const sideBySide = (columns: Element[]): boolean => {
        const rects = columns.map((c) => c.getBoundingClientRect()).sort((a, b) => a.left - b.left);
        return rects.every((r, i) => i === 0 || r.left >= (rects[i - 1]?.right ?? 0) - 1);
      };
      const rowsOf = (columns: Element[]): Element[][] => {
        const rows: Element[][] = [];
        for (const column of columns) {
          const top = column.getBoundingClientRect().top;
          const row = rows.find((r) => Math.abs((r[0]?.getBoundingClientRect().top ?? Infinity) - top) <= sameRow);
          if (row) row.push(column);
          else rows.push([column]);
        }
        return rows;
      };
      const exempt = (el: Element): boolean => el.closest("[data-uneven-ok], nav, header, footer") !== null;
      const problems: { selector: string; heights: number[] }[] = [];
      for (const el of Array.from(document.body.querySelectorAll("*"))) {
        if (exempt(el) || !isRow(getComputedStyle(el)) || !shown(el)) continue;
        const narrowest = Math.max(minWidth, el.getBoundingClientRect().width * minShare);
        const columns = Array.from(el.children).filter((c) => shown(c) && c.getBoundingClientRect().height >= minColumn && c.getBoundingClientRect().width >= narrowest);
        for (const row of rowsOf(columns)) {
          if (row.length < 2 || !sideBySide(row)) continue;
          const heights = row.map((c) => Math.round(contentHeight(c)));
          if (Math.max(...heights) - Math.min(...heights) > allowed) problems.push({ selector: path(el), heights });
        }
      }
      return problems;
    },
    { tolerance, minColumn: MIN_COLUMN_PX, minWidth: MIN_COLUMN_WIDTH_PX, minShare: MIN_COLUMN_SHARE, sameRow: SAME_ROW_PX },
  );
}
