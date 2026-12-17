import sharp from "sharp";

const FONT = "system-ui, -apple-system, Segoe UI, sans-serif";
const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Marks what the kit draws when a site has no designed mark or share card; `site-kit audit` fails a site that still serves it.
export const GENERIC_MARKER = "site-kit-generic";

export function initialSvg(site, size, padding) {
  const initial = escape(site.name.trim().charAt(0).toUpperCase() || "S");
  const inner = size - padding * 2;
  const radius = Math.round(inner * 0.22);
  return `<svg xmlns="http://www.w3.org/2000/svg" data-${GENERIC_MARKER}="initial" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" fill="${padding > 0 ? site.themeColor : "none"}"/>
  <rect x="${padding}" y="${padding}" width="${inner}" height="${inner}" rx="${radius}" fill="${site.themeColor}"/>
  <text x="50%" y="50%" dy="0.35em" text-anchor="middle" font-family="${FONT}" font-weight="700" font-size="${Math.round(inner * 0.58)}" fill="#ffffff">${initial}</text>
</svg>`;
}

async function renderMark(svg, size) {
  const input = Buffer.from(svg);
  const { width = size } = await sharp(input).metadata();
  return sharp(input, { density: (72 * size) / width }).resize(size, size).png().toBuffer();
}

async function markPng(svg, size, padding, background) {
  if (padding === 0) return renderMark(svg, size);
  const inner = await renderMark(svg, size - padding * 2);
  return sharp({ create: { width: size, height: size, channels: 4, background } }).composite([{ input: inner, left: padding, top: padding }]).png().toBuffer();
}

function wrap(text, max) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if ((line + " " + word).trim().length > max) {
      lines.push(line.trim());
      line = word;
    } else {
      line = `${line} ${word}`;
    }
  }
  if (line.trim()) lines.push(line.trim());
  return lines.slice(0, 3);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Adds a PNG tEXt chunk right after IHDR (8-byte signature + 25-byte IHDR chunk).
export function tagPng(png, keyword, text) {
  const body = Buffer.from(`${keyword}\0${text}`, "latin1");
  const type = Buffer.from("tEXt", "latin1");
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([type, body])));
  return Buffer.concat([png.subarray(0, 33), head, type, body, crc, png.subarray(33)]);
}

const SVG_ROOT = /^\s*(?:<\?xml[^>]*>\s*)?<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/;
const ROOT_ONLY = /\s(?:xmlns(?::\w+)?|width|height)="[^"]*"/g;

function svgParts(svg) {
  const match = SVG_ROOT.exec(svg);
  if (!match) throw new Error("A site mark must be one <svg> element.");
  return { attrs: match[1].replace(ROOT_ONLY, ""), inner: match[2] };
}

// One favicon.svg holding both cuts: browsers pick the SVG over every PNG, so without the 16 px cut inside it a tab shows the big mark shrunk. The SVG's own media query sees the size it is drawn at.
export function faviconSvg(mark, mark16) {
  if (!mark16) return mark;
  const big = svgParts(mark);
  const small = svgParts(mark16);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><style>.s{display:none}@media (max-width:24px){.l{display:none}.s{display:inline}}</style><svg class="l" width="64" height="64"${big.attrs}>${big.inner}</svg><svg class="s" width="64" height="64"${small.attrs}>${small.inner}</svg></svg>`;
}

export function ogSvg(site, withMark = false) {
  const desc = wrap(site.description.replace(/\[Replace:[^\]]*\]/g, "").trim(), 48)
    .map((l, i) => `<text x="80" y="${380 + i * 52}" font-size="38" fill="#c9cdd8">${escape(l)}</text>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="${site.backgroundColor}"/>
  <g font-family="${FONT}">
    <text x="${withMark ? 200 : 80}" y="${withMark ? 158 : 170}" font-size="34" fill="#c9cdd8">${escape(site.domain)}</text>
    <text x="80" y="290" font-size="84" font-weight="700" fill="#ffffff">${escape(site.name)}</text>
    ${desc}
  </g>
</svg>`;
}

const SIZES = [
  { file: "public/icons/icon-192.png", size: 192, padding: 0, app: true },
  { file: "public/icons/icon-512.png", size: 512, padding: 0, app: true },
  { file: "public/icons/icon-maskable-512.png", size: 512, padding: 64, app: true },
  { file: "public/icons/apple-touch-icon.png", size: 180, padding: 0, app: true },
  { file: "public/icons/favicon-96.png", size: 96, padding: 0 },
  { file: "public/icons/favicon-32.png", size: 32, padding: 0 },
  { file: "public/icons/favicon-16.png", size: 16, padding: 0, small: true },
];

export function icoFile(pngs) {
  const header = Buffer.alloc(6 + pngs.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  let offset = header.length;
  pngs.forEach(({ size, data }, i) => {
    const at = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, at);
    header.writeUInt8(size >= 256 ? 0 : size, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(data.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...pngs.map(({ data }) => data)]);
}

const ICO_SIZES = [16, 32, 48];

async function favicon(site, mark, mark16) {
  const pngs = await Promise.all(
    ICO_SIZES.map(async (size) => {
      const svg = (size === 16 ? mark16 : null) ?? mark;
      const data = svg ? await markPng(svg, size, 0, site.themeColor) : await sharp(Buffer.from(initialSvg(site, size, 0))).png().toBuffer();
      return { size, data };
    }),
  );
  return icoFile(pngs);
}

async function genericOg(site, mark) {
  const card = sharp(Buffer.from(ogSvg(site, Boolean(mark))));
  const png = mark ? card.composite([{ input: await renderMark(mark, 96), left: 80, top: 96 }]) : card;
  return tagPng(await png.png({ compressionLevel: 9 }).toBuffer(), "Comment", GENERIC_MARKER);
}

// The project's own designed card (1200 x 630 SVG), rendered as is.
async function og(site, { mark, ogCard }) {
  if (!ogCard) return genericOg(site, mark);
  return sharp(Buffer.from(ogCard), { density: 72 }).resize(1200, 630).png({ compressionLevel: 9 }).toBuffer();
}

// The app icon is a full-bleed square that owns its maskable safe zone, so it is drawn without padding.
function iconSource({ small, app, padding }, { mark, mark16, iconApp }) {
  if (app && iconApp) return { svg: iconApp, padding: 0 };
  return { svg: (small ? mark16 : null) ?? mark, padding };
}

export async function brandImages(site, { mark = null, mark16 = null, iconApp = null, ogCard = null } = {}) {
  const icons = await Promise.all(
    SIZES.map(async (entry) => {
      const { file, size } = entry;
      const { svg, padding } = iconSource(entry, { mark, mark16, iconApp });
      const png = svg ? await markPng(svg, size, padding, site.themeColor) : await sharp(Buffer.from(initialSvg(site, size, padding))).png({ compressionLevel: 9 }).toBuffer();
      return { file, data: png };
    }),
  );
  return [
    ...icons,
    { file: "public/favicon.ico", data: await favicon(site, mark, mark16) },
    { file: "public/og/default.png", data: await og(site, { mark, ogCard }) },
    { file: "public/favicon.svg", data: Buffer.from(mark ? faviconSvg(mark, mark16) : initialSvg(site, 64, 0)) },
  ];
}
