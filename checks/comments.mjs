// Code comments are notes for developers, not copy a visitor reads. The rules
// that judge user-facing text (em dashes, headings in chrome, overscroll) run on
// the text with its comments blanked out. Every character of a comment becomes a
// space, except line breaks, so offsets and line numbers stay the same.

const blank = (s) => s.replace(/[^\n]/g, " ");

// `//` starts a comment only after a boundary, so "https://" in a string-free
// spot (JSX text, an Astro template) is left alone.
const LINE_COMMENT_BEFORE = /[\s;,{}()[\]=>]/;

function scanScript(text) {
  let out = "";
  let i = 0;
  let quote = null;
  while (i < text.length) {
    const c = text[i];
    if (quote) {
      if (c === "\\") { out += text.slice(i, i + 2); i += 2; continue; }
      if (c === quote || (c === "\n" && quote !== "`")) quote = null;
      out += c; i += 1; continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += blank(text.slice(i, stop)); i = stop; continue;
    }
    if (c === "/" && text[i + 1] === "/" && (i === 0 || LINE_COMMENT_BEFORE.test(text[i - 1]))) {
      const end = text.indexOf("\n", i);
      const stop = end === -1 ? text.length : end;
      out += blank(text.slice(i, stop)); i = stop; continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    out += c; i += 1;
  }
  return out;
}

const htmlComments = (text) => text.replace(/<!--[\s\S]*?-->/g, blank);
const cssComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, blank);

/** The file's text with its comments blanked, by the language its extension names. */
export function withoutComments(text, file) {
  if (/\.css$/.test(file)) return cssComments(text);
  if (/\.html$/.test(file)) return htmlComments(text);
  if (/\.astro$/.test(file)) return scanScript(htmlComments(text));
  if (/\.(tsx?|jsx?|mjs|cjs)$/.test(file)) return scanScript(text);
  return text;
}
