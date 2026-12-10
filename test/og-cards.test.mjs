import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cardProblems, renderCards } from "../assets/og.mjs";

const KIT = fileURLToPath(new URL("../bin/site-kit.mjs", import.meta.url));
let dir = "";

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "kit-og-"));
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

// A photo on the right, a coloured band on the left: both must come from files next to the layout.
const html = (card) => `<!doctype html><style>html,body{margin:0}body{width:1200px;height:630px;background:#fff;position:relative}
.band{position:absolute;left:0;top:0;width:600px;height:630px;background:${card.colour}}
img{position:absolute;right:0;top:0;width:600px;height:630px}</style>
<div class="band"></div><img src="images/${card.image}" alt="">`;

async function pixel(file, x, y) {
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
}

async function photo(rel, rgb) {
  const file = path.join(dir, "brand", rel);
  mkdirSync(path.dirname(file), { recursive: true });
  await sharp({ create: { width: 60, height: 63, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toFile(file);
}

describe("cardProblems", () => {
  it("accepts a layout with an html function and unique slugs", () => {
    expect(cardProblems({ html, cards: [{ slug: "home" }, { slug: "square-crop" }, { slug: "1080x1080" }] })).toEqual([]);
  });

  it("asks for html(card) and for at least one card", () => {
    expect(cardProblems({ cards: [{ slug: "home" }] })[0]).toMatch(/html\(card\)/);
    expect(cardProblems({ html, cards: [] })[0]).toMatch(/one entry per page/);
    expect(cardProblems(undefined)[0]).toMatch(/html\(card\)/);
  });

  it("refuses a duplicate slug, so no two pages end up sharing a card", () => {
    expect(cardProblems({ html, cards: [{ slug: "home" }, { slug: "about" }, { slug: "home" }] })).toEqual(['Two cards share the slug "home". Each page gets its own card.']);
  });

  it("refuses slugs that are not plain file names", () => {
    const problems = cardProblems({ html, cards: [{ slug: "../escape" }, { slug: "Home" }, {}, { slug: "" }] });
    expect(problems).toHaveLength(4);
    expect(problems[0]).toMatch(/Card 1 has slug "..\/escape"/);
  });
});

describe("renderCards", () => {
  it("writes one 1200 x 630 PNG per card, drawn from the card's own data and files next to the layout", async () => {
    await photo("images/a.png", [0, 0, 255]);
    await photo("images/b.png", [0, 255, 0]);
    const layout = { html, cards: [{ slug: "home", colour: "#ff0000", image: "a.png" }, { slug: "about", colour: "#000000", image: "b.png" }] };
    const out = path.join(dir, "public", "og");
    expect(await renderCards({ layout, layoutDir: path.join(dir, "brand"), outDir: out })).toEqual(["home", "about"]);
    const meta = await sharp(path.join(out, "home.png")).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["png", 1200, 630]);
    expect(await pixel(path.join(out, "home.png"), 100, 300)).toEqual([255, 0, 0]);
    expect(await pixel(path.join(out, "home.png"), 900, 300)).toEqual([0, 0, 255]);
    expect(await pixel(path.join(out, "about.png"), 100, 300)).toEqual([0, 0, 0]);
    expect(await pixel(path.join(out, "about.png"), 900, 300)).toEqual([0, 255, 0]);
    expect(readFileSync(path.join(dir, "brand", "home.html"), "utf8")).toBe(html(layout.cards[0]));
  }, 30_000);

  it("draws the layout's own web font, loaded from next to the layout", async () => {
    // Codicon, the icon font in playwright-core (a dev dependency): its glyphs sit in the private-use area,
    // so without the font the character draws as nothing or a box.
    const font = path.join(path.dirname(createRequire(import.meta.url).resolve("playwright-core/package.json")), "lib/vite/recorder/assets/codicon-DCmgc-ay.ttf");
    mkdirSync(path.join(dir, "brand"), { recursive: true });
    writeFileSync(path.join(dir, "brand", "f.ttf"), readFileSync(font));
    const page = (family) => `<!doctype html><style>@font-face{font-family:K;src:url("f.ttf") format("truetype")}html,body{margin:0}body{width:1200px;height:630px;background:#fff}
p{margin:0;font:400 300px ${family};color:#000}</style><p>&#xEA60;</p>`;
    const layout = { html: (card) => page(card.family), cards: [{ slug: "kit", family: "K, monospace" }, { slug: "fallback", family: "monospace" }] };
    await renderCards({ layout, layoutDir: path.join(dir, "brand"), outDir: path.join(dir, "og") });
    const [a, b] = await Promise.all(["kit", "fallback"].map((s) => readFileSync(path.join(dir, "og", `${s}.png`))));
    expect(a.equals(b)).toBe(false);
  }, 30_000);

  it("refuses a duplicate slug and renders none of the cards", async () => {
    await expect(renderCards({ layout: { html, cards: [{ slug: "a" }, { slug: "a" }] }, layoutDir: dir, outDir: dir })).rejects.toThrow(/share the slug "a"/);
    expect(existsSync(path.join(dir, "a.png"))).toBe(false);
  });

  it("names the card whose html() throws", async () => {
    const layout = { html: (card) => { if (card.slug === "b") throw new Error("no photo"); return "<!doctype html>"; }, cards: [{ slug: "a" }, { slug: "b" }] };
    await expect(renderCards({ layout, layoutDir: dir, outDir: path.join(dir, "og") })).rejects.toThrow('Card "b": no photo');
    expect(existsSync(path.join(dir, "og", "a.png"))).toBe(true);
  }, 30_000);
});

describe("site-kit og", () => {
  const run = () => spawnSync(process.execPath, [KIT, "og"], { cwd: dir, encoding: "utf8" });

  it("renders the cards that og.layout in site-kit.config.json names", async () => {
    await photo("images/a.png", [0, 0, 255]);
    writeFileSync(path.join(dir, "site-kit.config.json"), JSON.stringify({ og: { layout: "brand/cards.mjs" } }));
    const layout = [
      'export const cards = [{ slug: "home" }];',
      'export const html = () => `<!doctype html><style>html,body{margin:0}body{width:1200px;height:630px}div{width:600px;height:630px;background:#f00}</style><div></div><img src="images/a.png" style="position:absolute;right:0;top:0;width:600px;height:630px" alt="">`;',
    ];
    writeFileSync(path.join(dir, "brand", "cards.mjs"), `${layout.join("\n")}\n`);
    const result = run();
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(`OG cards: 1 written to ${path.join("public", "og")}, sources next to brand/cards.mjs.\n`);
    expect(await pixel(path.join(dir, "public", "og", "home.png"), 100, 300)).toEqual([255, 0, 0]);
    expect(await pixel(path.join(dir, "public", "og", "home.png"), 900, 300)).toEqual([0, 0, 255]);
  }, 30_000);

  it("says what to set when og.layout is missing", () => {
    writeFileSync(path.join(dir, "site-kit.config.json"), "{}");
    const result = run();
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Set "og": \{ "layout"/);
  });
});
