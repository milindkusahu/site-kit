import sharp from "sharp";

const FONT = "system-ui, -apple-system, Segoe UI, sans-serif";
const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function initialSvg(site, size, padding) {
  const initial = escape(site.name.trim().charAt(0).toUpperCase() || "S");
  const inner = size - padding * 2;
  const radius = Math.round(inner * 0.22);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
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
  { file: "public/icons/icon-192.png", size: 192, padding: 0 },
  { file: "public/icons/icon-512.png", size: 512, padding: 0 },
  { file: "public/icons/icon-maskable-512.png", size: 512, padding: 64 },
  { file: "public/icons/apple-touch-icon.png", size: 180, padding: 0 },
  { file: "public/icons/favicon-32.png", size: 32, padding: 0 },
  { file: "public/icons/favicon-16.png", size: 16, padding: 0, small: true },
];

async function og(site, mark) {
  const card = sharp(Buffer.from(ogSvg(site, Boolean(mark))));
  if (!mark) return card.png({ compressionLevel: 9 }).toBuffer();
  return card.composite([{ input: await renderMark(mark, 96), left: 80, top: 96 }]).png({ compressionLevel: 9 }).toBuffer();
}

export async function brandImages(site, { mark = null, mark16 = null } = {}) {
  const icons = await Promise.all(
    SIZES.map(async ({ file, size, padding, small }) => {
      const svg = (small ? mark16 : null) ?? mark;
      const png = svg ? await markPng(svg, size, padding, site.themeColor) : await sharp(Buffer.from(initialSvg(site, size, padding))).png({ compressionLevel: 9 }).toBuffer();
      return { file, data: png };
    }),
  );
  return [...icons, { file: "public/og/default.png", data: await og(site, mark) }, { file: "public/favicon.svg", data: Buffer.from(mark ?? initialSvg(site, 64, 0)) }];
}
