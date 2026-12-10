const SWITCH_CLASS = /(^|\s)(dark:(hidden|block|inline|inline-block|flex|grid)|(light|dark)-(only|mode|theme|img|image)|(only|show|hide)-(light|dark))(\s|$)/;

function schemeBlocks(css) {
  const blocks = [];
  for (const start of css.matchAll(/@media[^{]*prefers-color-scheme[^{]*\{/g)) {
    let depth = 1;
    let i = start.index + start[0].length;
    for (; i < css.length && depth > 0; i += 1) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    blocks.push(css.slice(start.index + start[0].length, i));
  }
  return blocks;
}

function schemeClasses(root) {
  const names = new Set();
  for (const style of root.querySelectorAll("style")) {
    for (const block of schemeBlocks(style.textContent)) for (const m of block.matchAll(/\.([\w-]+)/g)) names.add(m[1]);
  }
  return names;
}

const sourceKey = (img) => {
  const src = (img.getAttribute("src") ?? "").split(/[?#]/)[0].toLowerCase();
  return src.replace(/(^|[-_./@])(light|dark)(?=$|[-_./])/g, "$1");
};

const themeTokens = (img) => (img.getAttribute("class") ?? "").split(/\s+/).filter((c) => !c.includes(":")).flatMap((c) => c.split(/[-_]/));

// A plain class such as ti-dark or img-light (a Tailwind variant like dark:invert doesn't count).
const hasThemeToken = (img) => themeTokens(img).some((t) => t === "dark" || t === "light");

function isSwitched(img, hidingClasses) {
  const classes = img.getAttribute("class") ?? "";
  const inDarkPicture = img.parentNode?.querySelector?.("source[media*=prefers-color-scheme]");
  return !inDarkPicture && (SWITCH_CLASS.test(classes) || hasThemeToken(img) || classes.split(/\s+/).some((c) => hidingClasses.has(c)));
}

function isPair(a, b) {
  const alt = (a.getAttribute("alt") ?? "").trim().toLowerCase();
  const sameAlt = alt !== "" && alt === (b.getAttribute("alt") ?? "").trim().toLowerCase();
  const nameKey = sourceKey(a);
  const namePair = nameKey !== "" && nameKey === sourceKey(b) && a.getAttribute("src") !== b.getAttribute("src");
  return sameAlt || namePair;
}

/** Pairs [a, b] of images that are the light and dark copy of one picture, one hidden by CSS. */
export function themePairs(imgs, root) {
  const hiding = schemeClasses(root);
  const switched = new Set(imgs.filter((img) => isSwitched(img, hiding)));
  const pairs = [];
  for (const [i, a] of imgs.entries()) {
    const b = imgs.slice(i + 1).find((other) => (switched.has(a) || switched.has(other)) && isPair(a, other));
    if (b) pairs.push([a, b]);
  }
  return pairs;
}

const mentionsDark = (img) => /(^|[-_./@])dark(?=$|[-_./])/i.test(img.getAttribute("src") ?? "") || themeTokens(img).includes("dark");

/** The dark copy of a pair: the one named dark, else the second. */
export const darkHalf = ([a, b]) => (mentionsDark(a) && !mentionsDark(b) ? a : b);
