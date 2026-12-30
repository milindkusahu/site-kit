import { MARKDOWN_TYPE, NOT_FOUND_TWIN, markdownTwin, pageOfTwin, prefersMarkdown } from "./negotiate.ts";

export type AssetsEnv = { readonly ASSETS: { fetch: (request: Request) => Promise<Response> } };

const isHtml = (response: Response): boolean => (response.headers.get("Content-Type") ?? "").startsWith("text/html");

function withVary(response: Response): Response {
  const varied = new Response(response.body, response);
  varied.headers.append("Vary", "Accept");
  return varied;
}

function asMarkdown(response: Response, status: number, page?: URL): Response {
  const headers = new Headers(response.headers);
  headers.set("Content-Type", MARKDOWN_TYPE);
  headers.set("Vary", "Accept");
  if (page !== undefined) headers.set("Link", `<${page.href}>; rel="canonical"`);
  return new Response(response.body, { status, headers });
}

function asTwin(response: Response, url: URL): Response {
  const headers = new Headers(response.headers);
  const page = pageOfTwin(url.pathname);
  headers.set("Content-Type", MARKDOWN_TYPE);
  headers.set("X-Robots-Tag", "noindex");
  if (page !== null) headers.set("Link", `<${new URL(page, url).href}>; rel="canonical"`);
  return new Response(response.body, { status: response.status, headers });
}

function asset(request: Request, env: AssetsEnv, path: string): Promise<Response> {
  return env.ASSETS.fetch(new Request(new URL(path, request.url), request));
}

const NOT_FOUND_PAGE = "/404.html";

async function notFoundPage(request: Request, env: AssetsEnv): Promise<Response> {
  const page = await asset(request, env, NOT_FOUND_PAGE);
  const moved = page.headers.get("Location");
  return moved === null ? page : asset(request, env, moved);
}

/** A miss is never cached: `_headers` gives every address under /_astro/ a year, also one that a deploy just took away. */
async function notFound(request: Request, env: AssetsEnv, missing: Response): Promise<Response> {
  const page = isHtml(missing) ? missing : await notFoundPage(request, env);
  const headers = new Headers(isHtml(page) ? page.headers : missing.headers);
  headers.append("Vary", "Accept");
  headers.set("Cache-Control", "no-store");
  return new Response(isHtml(page) ? page.body : missing.body, { status: 404, headers });
}

async function markdownFor(request: Request, env: AssetsEnv): Promise<Response> {
  const url = new URL(request.url);
  const twin = markdownTwin(url.pathname);
  if (twin !== null) {
    const copy = await asset(request, env, twin);
    if (copy.ok) return asMarkdown(copy, 200, new URL(url.pathname, url));
  }
  const page = await env.ASSETS.fetch(request);
  if (page.status === 404) return asMarkdown(await asset(request, env, NOT_FOUND_TWIN), 404);
  return withVary(page);
}

export async function handle(request: Request, env: AssetsEnv): Promise<Response> {
  const readable = request.method === "GET" || request.method === "HEAD";
  if (readable && prefersMarkdown(request.headers.get("Accept"))) return markdownFor(request, env);
  const response = await env.ASSETS.fetch(request);
  if (response.status === 404) return notFound(request, env, response);
  const url = new URL(request.url);
  if (response.ok && url.pathname.endsWith(".md")) return asTwin(response, url);
  return isHtml(response) ? withVary(response) : response;
}

export default { fetch: handle };
