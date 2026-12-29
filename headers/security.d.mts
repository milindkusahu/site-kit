/** agentLinks: false leaves out the Link header that points agents at /llms.txt and /sitemap.xml (default true). wasm: true adds 'wasm-unsafe-eval' to script-src, for WebAssembly such as the HEIC decoder in site-kit/image/heic. scriptHashes (`sha256-...`, from inlineScriptHashes) are added to script-src; browsers that read them ignore 'unsafe-inline'. frames: https origins a page may frame, such as a video player (`frame-src`; ads on opens every https source). */
export type HeaderOptions = { dev?: boolean; ads?: string; analytics?: boolean; agentLinks?: boolean; wasm?: boolean; scriptHashes?: readonly string[]; frames?: readonly string[] };
export function securityHeaders(options?: HeaderOptions): { key: string; value: string }[];
export function headersFile(options?: HeaderOptions): string;
/** holdsTool: the page has a [data-tool], so it may send Cross-Origin-Embedder-Policy (threaded WebAssembly needs it). */
export function headerProblems(headers: Headers, options?: { holdsTool?: boolean }): string[];
export const REQUIRED_HEADERS: string[];
/** `sha256-...` of every inline executable script in an HTML document (not src=, JSON-LD, JSON or speculation rules), sorted and unique. */
export function inlineScriptHashes(html: string): string[];
