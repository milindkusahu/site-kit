import type { Page } from "@playwright/test";

export type Point = { readonly x: number; readonly y: number };

const SWIPE_STEPS = 8;

export async function swipe(page: Page, from: Point, by: Point): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x, y: from.y }] });
  for (let i = 1; i <= SWIPE_STEPS; i++) {
    const point = { x: from.x + (by.x * i) / SWIPE_STEPS, y: from.y + (by.y * i) / SWIPE_STEPS };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}
