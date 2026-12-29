const ANALYTICS = ["https://www.googletagmanager.com", "https://*.google-analytics.com", "https://*.analytics.google.com"];
// @see https://developers.google.com/tag-platform/security/guides/csp
const ANALYTICS_BEACONS = ["https://*.googletagmanager.com", "https://*.g.doubleclick.net", "https://www.google.com"];

const quoted = (hashes) => hashes.map((h) => `'${h}'`);
const HTTPS_ORIGIN = /^https:\/\/[a-z0-9.-]+(:\d+)?$/i;

// The sources a page may frame: any https page when ads are on (ad iframes come from many hosts), else only the named origins.
function frameSources(adsOn, frames) {
  const bad = frames.filter((origin) => !HTTPS_ORIGIN.test(origin));
  if (bad.length > 0) throw new Error(`frames takes an https origin such as https://www.youtube-nocookie.com, not ${bad.join(", ")}.`);
  if (adsOn) return "https:";
  return frames.length > 0 ? frames.join(" ") : "'none'";
}

function csp({ dev = false, ads = "none", analytics = false, wasm = false, scriptHashes = [], frames = [] } = {}) {
  const adsOn = ads !== "none" && ads !== "placeholder";
  const scripts = ["'self'", "'unsafe-inline'", ...quoted(scriptHashes), ...(dev ? ["'unsafe-eval'"] : []), ...(wasm && !dev ? ["'wasm-unsafe-eval'"] : []), ...(analytics ? ANALYTICS : []), ...(adsOn ? ["https:"] : [])];
  const connect = ["'self'", ...(analytics ? [...ANALYTICS, ...ANALYTICS_BEACONS] : []), ...(adsOn ? ["https:"] : []), ...(dev ? ["ws:"] : [])];
  return [
    "default-src 'self'",
    `script-src ${scripts.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src ${connect.join(" ")}`,
    `frame-src ${frameSources(adsOn, frames)}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "media-src 'self' blob: data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function securityHeaders(options = {}) {
  return [
    { key: "Content-Security-Policy", value: csp(options) },
    { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    ...(options.agentLinks === false ? [] : [{ key: "Link", value: '</llms.txt>; rel="describedby"; type="text/markdown", </sitemap.xml>; rel="sitemap"; type="application/xml"' }]),
  ];
}

const NOT_SCRIPT = /\btype\s*=\s*["']?(application\/(ld\+)?json|text\/(template|html|plain)|speculationrules)/i;

// Browsers that understand a hash ignore 'unsafe-inline', so listing every inline script's hash makes the policy strict.
// Build time only. node:crypto loads here, not at the top, because a Worker imports this module and has no node:crypto.
export function inlineScriptHashes(html) {
  const { createHash } = process.getBuiltinModule("node:crypto");
  const hashes = new Set();
  for (const [, attrs, body] of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\ssrc\s*=/i.test(attrs ?? "") || NOT_SCRIPT.test(attrs ?? "") || body === "") continue;
    hashes.add(`sha256-${createHash("sha256").update(body, "utf8").digest("base64")}`);
  }
  return [...hashes].sort();
}

export function headersFile(options = {}) {
  const lines = securityHeaders(options).map((h) => `  ${h.key}: ${h.value}`);
  return `/*\n${lines.join("\n")}\n\n/_astro/*\n  Cache-Control: public, max-age=31536000, immutable\n\n/icons/*\n  Cache-Control: public, max-age=604800\n`;
}

export const REQUIRED_HEADERS = ["content-security-policy", "strict-transport-security", "x-content-type-options", "referrer-policy", "permissions-policy"];

export function headerProblems(headers, { holdsTool = false } = {}) {
  const get = (name) => headers.get(name) ?? "";
  const problems = REQUIRED_HEADERS.filter((h) => !get(h)).map((h) => `Missing ${h} header.`);
  const policy = get("content-security-policy");
  if (policy) {
    for (const directive of ["object-src 'none'", "base-uri 'self'", "frame-ancestors"]) if (!policy.includes(directive)) problems.push(`CSP lacks ${directive}.`);
    if (/script-src[^;]*\*(\s|;|$)/.test(policy)) problems.push("CSP script-src allows any origin (*).");
  }
  if (get("x-content-type-options") && get("x-content-type-options") !== "nosniff") problems.push("X-Content-Type-Options must be nosniff.");
  if (get("cross-origin-embedder-policy") && !holdsTool) problems.push("Cross-Origin-Embedder-Policy is set on a page without the tool; it blocks ad iframes. Set it only on pages that hold the tool ([data-tool]).");
  return problems;
}
