import type { CDPSession, Page } from "@playwright/test";

export type Point = { readonly x: number; readonly y: number };

/** Finger gap in CSS pixels at the start and end of a pinch. Wider at the end zooms in. */
export type Spread = { readonly from: number; readonly to: number };

const SWIPE_STEPS = 8;
const PINCH_STEPS = 10;

async function touch(page: Page, run: (cdp: CDPSession) => Promise<void>): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await run(cdp);
  await cdp.detach();
}

export async function swipe(page: Page, from: Point, by: Point): Promise<void> {
  await touch(page, async (cdp) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x, y: from.y }] });
    for (let i = 1; i <= SWIPE_STEPS; i++) {
      const point = { x: from.x + (by.x * i) / SWIPE_STEPS, y: from.y + (by.y * i) / SWIPE_STEPS };
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  });
}

function fingers(center: Point, gap: number): { x: number; y: number; id: number }[] {
  return [
    { x: center.x - gap / 2, y: center.y, id: 0 },
    { x: center.x + gap / 2, y: center.y, id: 1 },
  ];
}

/** Two fingers side by side on `center`, moving from one gap to another. */
export async function pinch(page: Page, center: Point, spread: Spread): Promise<void> {
  await touch(page, async (cdp) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(center, spread.from) });
    for (let i = 1; i <= PINCH_STEPS; i++) {
      const gap = spread.from + ((spread.to - spread.from) * i) / PINCH_STEPS;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(center, gap) });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  });
}

const CLOSES_ON_BACK = 'dialog:modal, [popover]:not([popover="manual"]):popover-open';

/**
 * Android's Back gesture: a close request when a modal dialog or an auto popover is open
 * (Escape sends the same close request in Chrome), otherwise one step back in history.
 */
export async function androidBack(page: Page): Promise<void> {
  const closable = await page.evaluate((selector) => document.querySelector(selector) !== null, CLOSES_ON_BACK);
  if (closable) await page.keyboard.press("Escape");
  else await page.goBack();
}
