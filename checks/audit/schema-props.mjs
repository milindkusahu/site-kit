import { jsonLd, walkJson } from "./html.mjs";

const ARTICLES = new Set(["Article", "BlogPosting", "NewsArticle"]);
const VIDEO_PROPS = ["name", "thumbnailUrl", "uploadDate"];

const typesOf = (node) => [node["@type"]].flat().filter((t) => typeof t === "string");
const missing = (node, props) => props.filter((p) => !node[p] || (Array.isArray(node[p]) && node[p].length === 0));

const isRef = (node) => Boolean(node["@id"]) && Object.keys(node).every((k) => k === "@id" || k === "@type");

// A node that is only a reference ({ "@id" } or { "@type", "@id" }) points at the full node elsewhere on the page.
function resolver(nodes) {
  const byId = new Map(nodes.filter((n) => n["@id"] && !isRef(n)).map((n) => [n["@id"], n]));
  return (value) =>
    [value]
      .flat()
      .map((one) => (typeof one === "string" && one ? { name: one } : one))
      .filter((one) => one && typeof one === "object")
      .map((one) => (isRef(one) ? byId.get(one["@id"]) : one))
      .filter(Boolean);
}

function videoProblems(node) {
  const lacks = missing(node, VIDEO_PROPS);
  return lacks.length > 0 ? [`VideoObject has no ${lacks.join(", ")}.`] : [];
}

function articleProblems(node, resolve) {
  const type = typesOf(node).find((t) => ARTICLES.has(t));
  const out = missing(node, ["image"]).map(() => `${type} has no image.`);
  const authors = resolve(node.author);
  if (authors.length === 0) out.push(`${type} has no author.`);
  else if (authors.some((a) => !a.url)) out.push(`${type} author has no url.${authors.some((a) => a.name && Object.keys(a).length === 1) ? " Give the author as a Person with a url." : ""}`);
  return out;
}

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// A date-only value means the whole day, so compare days when either side has no time.
function isBefore(a, b) {
  if (DAY_ONLY.test(a) || DAY_ONLY.test(b)) return a.slice(0, 10) < b.slice(0, 10);
  return Date.parse(a) < Date.parse(b);
}

function dateProblems(node) {
  const { datePublished: pub, dateModified: mod } = node;
  if (typeof pub !== "string" || typeof mod !== "string") return [];
  return isBefore(mod, pub) ? [`dateModified ${mod} is before datePublished ${pub}.`] : [];
}

function nodeProblems(node, resolve) {
  if (isRef(node)) return [];
  const types = typesOf(node);
  const out = dateProblems(node);
  if (types.includes("VideoObject")) out.push(...videoProblems(node));
  if (types.some((t) => ARTICLES.has(t))) out.push(...articleProblems(node, resolve));
  return out;
}

function identities(nodes, resolve) {
  const found = new Map();
  for (const node of nodes) {
    const authors = typesOf(node).some((t) => ARTICLES.has(t)) ? resolve(node.author) : [];
    for (const a of authors) found.set(a, "author");
    for (const p of resolve(node.publisher)) found.set(p, "publisher");
  }
  return found;
}

function sameAsProblems(nodes, resolve, seen) {
  const out = [];
  for (const [node, role] of identities(nodes, resolve)) {
    const key = node["@id"] ?? node.name ?? "";
    if (seen.has(key) || missing(node, ["sameAs"]).length === 0) continue;
    seen.add(key);
    out.push(`The ${role} ${node.name ?? ""} has no sameAs. Link its profiles (LinkedIn, X, GitHub, Wikipedia) so search engines can tell who it is.`.replace("  ", " "));
  }
  return out;
}

export function checkSchemaProps(ctx, page) {
  const nodes = [];
  for (const block of jsonLd(page.root)) if (block.ok) walkJson(block.value, (n) => nodes.push(n));
  const resolve = resolver(nodes);
  for (const node of nodes) for (const message of nodeProblems(node, resolve)) ctx.fail("tech/schema-props", page.url, message);
  if (ctx.launch) for (const message of sameAsProblems(nodes, resolve, (ctx.reportedSameAs ??= new Set()))) ctx.fail("tech/schema-sameas", page.url, message);
}
