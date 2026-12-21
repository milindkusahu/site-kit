import { describe, expect, it } from "vitest";
import { copyWords } from "../checks/audit/html.mjs";

// 2026-12-21: briefs took competitor word counts from DataForSEO's parse, which counted about half of what a browser
// shows (imagy.app 91 against 187), so maxWords ceilings came out far below the competitors' real pages.
describe("copyWords", () => {
  it("counts main copy and leaves out chrome, the tool and hidden text, as content/tool-length does", () => {
    const html = `<html><body><header>Logo Home Pricing</header><nav>One two three</nav>
      <main><h1>Square crop</h1><div data-tool><button>Upload a photo now</button></div>
      <p>Drop a photo and get a square.</p><div aria-hidden="true">hidden twin text</div></main>
      <footer>Terms Privacy</footer></body></html>`;
    expect(copyWords(html)).toBe(9);
  });

  it("falls back to the body when a page has no main", () => {
    expect(copyWords("<html><body><nav>Menu</nav><p>Four words of copy.</p></body></html>")).toBe(4);
  });
});
