import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { brandImages, ogSvg } from "../assets/icons.mjs";

const SITE = { name: "Example", domain: "example.com", description: "A short description of the example site.", themeColor: "#112233", backgroundColor: "#112233" };
const RED = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" fill="#ff0000"/></svg>`;
const BLUE = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><rect width="16" height="16" fill="#0000ff"/></svg>`;

const byFile = (images) => Object.fromEntries(images.map(({ file, data }) => [file, data]));

async function pixel(data, x, y) {
  const { data: raw, info } = await sharp(data).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return { size: [info.width, info.height], rgb: [raw[i], raw[i + 1], raw[i + 2]] };
}

describe("site-kit brand images", () => {
  it("draws every icon from the project's own mark, at its real size", async () => {
    const files = byFile(await brandImages(SITE, { mark: RED }));
    expect(await pixel(files["public/icons/icon-512.png"], 256, 256)).toEqual({ size: [512, 512], rgb: [255, 0, 0] });
    expect(await pixel(files["public/icons/favicon-32.png"], 16, 16)).toEqual({ size: [32, 32], rgb: [255, 0, 0] });
    expect(files["public/favicon.svg"].toString()).toBe(RED);
  });

  it("pads the maskable icon with the theme colour so the mark survives the mask", async () => {
    const files = byFile(await brandImages(SITE, { mark: RED }));
    expect((await pixel(files["public/icons/icon-maskable-512.png"], 8, 8)).rgb).toEqual([0x11, 0x22, 0x33]);
    expect((await pixel(files["public/icons/icon-maskable-512.png"], 256, 256)).rgb).toEqual([255, 0, 0]);
  });

  it("uses the separate 16 px cut for favicon-16 when one is given", async () => {
    const files = byFile(await brandImages(SITE, { mark: RED, mark16: BLUE }));
    expect(await pixel(files["public/icons/favicon-16.png"], 8, 8)).toEqual({ size: [16, 16], rgb: [0, 0, 255] });
    expect((await pixel(files["public/icons/favicon-32.png"], 16, 16)).rgb).toEqual([255, 0, 0]);
  });

  it("falls back to the name's initial without a mark", async () => {
    const files = byFile(await brandImages(SITE));
    expect(files["public/favicon.svg"].toString()).toContain(">E</text>");
    expect(Object.keys(files)).toContain("public/icons/favicon-16.png");
  });

  it("paints the share card in one flat colour, with no gradient", () => {
    expect(ogSvg(SITE)).not.toMatch(/Gradient/);
    expect(ogSvg(SITE)).toContain('fill="#112233"');
  });
});
