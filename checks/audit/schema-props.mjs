import { jsonLd, walkJson } from "./html.mjs";

const ARTICLES = new Set(["Article", "BlogPosting", "NewsArticle"]);
const VIDEO_PROPS = ["name", "thumbnailUrl", "uploadDate"];

const typesOf = (node) => [node["@type"]].flat().filter((t) => typeof t === "string");
const missing = (node, props) => props.filter((p) => !node[p] || (Array.isArray(node[p]) && node[p].length === 0));

// A node that is only { "@id": ... } points at the full node elsewhere on the page.
function resolver(nodes) {
  const byId = new Map(nodes.filter((n) => n["@id"] && Object.keys(n).length > 1).map((n) => [n["@id"], n]));
  return (value) => {
    const one = [value].flat()[0];
    if (!one || typeof one !== "object") return null;
    return Object.keys(one).length === 1 ? (byId.get(one["@id"]) ?? null) : one;
  };
}

function videoProblems(node) {
  const lacks = missing(node, VIDEO_PROPS);
  return lacks.length > 0 ? [`VideoObject has no ${lacks.join(", ")}.`] : [];
}

function articleProblems(node, resolve) {
  const type = typesOf(node).find((t) => ARTICLES.has(t));
  const out = missing(node, ["image"]).map(() => `${type} has no image.`);
  const author = resolve(node.author);
  if (!author) out.push(`${type} has no author.`);
  else if (!author.url) out.push(`${type} author has no url.`);
  return out;
}

function dateProblems(node) {
  const { datePublished: pub, dateModified: mod } = node;
  if (typeof pub !== "string" || typeof mod !== "string") return [];
  return Date.parse(mod) < Date.parse(pub) ? [`dateModified ${mod} is before datePublished ${pub}.`] : [];
}

function nodeProblems(node, resolve) {
  const types = typesOf(node);
  const out = dateProblems(node);
  if (types.includes("VideoObject")) out.push(...videoProblems(node));
  if (types.some((t) => ARTICLES.has(t))) out.push(...articleProblems(node, resolve));
  return out;
}

function identities(nodes, resolve) {
  const found = new Map();
  for (const node of nodes) {
    const author = typesOf(node).some((t) => ARTICLES.has(t)) ? resolve(node.author) : null;
    const publisher = resolve(node.publisher);
    if (author) found.set(author, "author");
    if (publisher) found.set(publisher, "publisher");
  }
  return found;
}

function sameAsProblems(nodes, resolve) {
  const out = [];
  for (const [node, role] of identities(nodes, resolve)) {
    if (missing(node, ["sameAs"]).length > 0) out.push(`The ${role} ${node.name ?? ""} has no sameAs. Link its profiles (LinkedIn, X, GitHub, Wikipedia) so search engines can tell who it is.`.replace("  ", " "));
  }
  return out;
}

export function checkSchemaProps(ctx, page) {
  const nodes = [];
  for (const block of jsonLd(page.root)) if (block.ok) walkJson(block.value, (n) => nodes.push(n));
  const resolve = resolver(nodes);
  for (const node of nodes) for (const message of nodeProblems(node, resolve)) ctx.fail("tech/schema-props", page.url, message);
  if (ctx.launch) for (const message of sameAsProblems(nodes, resolve)) ctx.fail("tech/schema-sameas", page.url, message);
}
