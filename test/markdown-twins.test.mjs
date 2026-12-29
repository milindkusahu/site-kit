import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeMarkdownTwins } from "../assets/markdown.mjs";

let dir = "";

function page(rel, { title = "Page", canonical, main, lang, head = "" }) {
  const file = path.join(dir, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  const link = canonical ? `<link rel="canonical" href="${canonical}">` : "";
  writeFileSync(file, `<!doctype html><html${lang ? ` lang="${lang}"` : ""}><head><title>${title}</title><meta name="description" content="About &quot;it&quot;">${link}${head}</head><body><header>Menu</header>${main ?? ""}</body></html>`);
}

const PAGE = "https://x.example/p/";

function bodyOf(inner, options = {}) {
  page("p/index.html", { canonical: PAGE, main: `<main>${inner}</main>`, ...options });
  writeMarkdownTwins(dir);
  return read("p/index.md").split("\n---\n\n")[1];
}

const read = (rel) => readFileSync(path.join(dir, rel), "utf8");

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "kit-md-"));
  page("index.html", { title: "Home", canonical: "https://x.example/", main: '<main><h1>Home</h1><p>See <a href="/tool/">the tool</a>.</p><script>x()</script></main>' });
  page("404.html", { title: "Not found", main: "<main><h1>Not here</h1></main>" });
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("site-kit markdown", () => {
  it("writes a copy with front matter, only the main content and absolute links", () => {
    writeMarkdownTwins(dir);
    const home = read("index.md");
    expect(home).toMatch(/^---\ntitle: "Home"\ndescription: "About \\"it\\""\nurl: https:\/\/x.example\/\n---\n\n# Home\n/);
    expect(home).toContain("[the tool](https://x.example/tool/)");
    expect(home).not.toContain("Menu");
    expect(home).not.toContain("x()");
  });

  it("replaces the tool with a note that links to the page, and drops controls", () => {
    page("tool/index.html", { canonical: "https://x.example/tool/", main: '<main><h1>Tool</h1><div data-tool><input><button>Go</button></div><button><b>Save</b></button><svg></svg></main>' });
    writeMarkdownTwins(dir, { toolNote: "Use the cropper at {url}." });
    const tool = read("tool/index.md");
    expect(tool).toContain("Use the cropper at <https://x.example/tool/>.");
    expect(tool).toContain("**Save**");
    expect(tool).not.toContain("Go");
  });

  it("writes the tool note once when a page has several tool regions", () => {
    page("two/index.html", { canonical: "https://x.example/two/", main: '<main><h1>Two</h1><div data-tool><input></div><p>Between</p><div data-tool><button>Copy</button></div></main>' });
    writeMarkdownTwins(dir, { toolNote: "Use it at {url}." });
    const two = read("two/index.md");
    expect(two.split("Use it at").length - 1).toBe(1);
    expect(two).toContain("Between");
    expect(two).not.toContain("Copy");
  });

  it("leaves out elements marked data-markdown=skip, such as the dark twin of a figure", () => {
    page("fig/index.html", { canonical: "https://x.example/fig/", main: '<main><h1>Fig</h1><figure><img src="/a-light.png" alt="Light shot"></figure><figure class="ti-dark" data-markdown="skip"><img src="/a-dark.png" alt="Dark shot"><figcaption>Dark caption</figcaption></figure></main>' });
    writeMarkdownTwins(dir);
    const fig = read("fig/index.md");
    expect(fig.match(/!\[/g)).toHaveLength(1);
    expect(fig).toContain("a-light.png");
    expect(fig).not.toContain("a-dark.png");
    expect(fig).not.toContain("Dark caption");
  });

  it("gives the 404 copy links to the sitemap and llms.txt", () => {
    writeMarkdownTwins(dir);
    const missing = read("404.md");
    expect(missing).toContain("url: https://x.example/404");
    expect(missing).toContain("(https://x.example/sitemap.xml)");
    expect(missing).toContain("(https://x.example/llms.txt)");
  });

  it("skips the offline page and files without a main element, and handles flat .html pages", () => {
    page("offline/index.html", { main: "<main><h1>Offline</h1></main>" });
    page("google123.html", {});
    page("about.html", { main: "<main><h1>About</h1></main>" });
    const written = writeMarkdownTwins(dir);
    expect(existsSync(path.join(dir, "offline", "index.md"))).toBe(false);
    expect(existsSync(path.join(dir, "google123.md"))).toBe(false);
    expect(read("about.md")).toContain("url: https://x.example/about\n");
    expect(written).toHaveLength(3);
  });

  it("leaves the site's own 404.md alone when 404.html is skipped", () => {
    writeFileSync(path.join(dir, "404.md"), "# My own list\n");
    writeMarkdownTwins(dir, { skip: ["offline", "404.html"] });
    expect(read("404.md")).toBe("# My own list\n");
    rmSync(path.join(dir, "404.md"));
    expect(() => writeMarkdownTwins(dir, { skip: ["404.html"] })).toThrow(/404\.md/);
  });

  it("fails clearly without a 404 page or an origin", () => {
    rmSync(path.join(dir, "404.html"));
    expect(() => writeMarkdownTwins(dir)).toThrow(/404\.md/);
    rmSync(path.join(dir, "index.html"));
    expect(() => writeMarkdownTwins(dir)).toThrow(/markdown\.origin/);
    expect(() => writeMarkdownTwins(path.join(dir, "nope"))).toThrow(/Run the build first/);
  });
});

describe("the content of a copy", () => {
  it("keeps each term of a definition list on one line with its answer", () => {
    expect(bodyOf('<dl><div><dt>Cost</dt><dd>Free</dd></div><dt>Account</dt><dd>See <a href="/a/">the rules</a></dd></dl>')).toBe("- **Cost**: Free\n- **Account**: See [the rules](https://x.example/a/)\n");
  });

  it("keeps every answer of a term, and a term that has none", () => {
    expect(bodyOf("<dl><dt>Formats</dt><dd>JPG</dd><dd>PNG</dd><dt>Soon</dt></dl>")).toBe("- **Formats**: JPG; PNG\n- **Soon**\n");
  });

  it("leaves out the page's own contents list and its breadcrumb", () => {
    const crumbs = { "@context": "https://schema.org", "@graph": [{ "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Home", item: "https://x.example/" }, { "@type": "ListItem", position: 2, name: "P", item: PAGE }] }] };
    const head = `<script type="application/ld+json">${JSON.stringify(crumbs)}</script>`;
    const inner = '<nav aria-label="Ruta"><a href="/">Home</a><span>P</span></nav><h1>P</h1><nav><p>On this page</p><a href="#a">First</a><a href="/p/#b">Second</a></nav><p>Text</p>';
    expect(bodyOf(inner, { head })).toBe("# P\n\nText\n");
  });

  it("keeps a nav that leads to other pages", () => {
    const body = bodyOf('<nav><p>Related pages</p><a href="/">Home</a><a href="/crop/">Crop</a></nav>');
    expect(body).toContain("Related pages");
    expect(body).toContain("[Home](https://x.example/) [Crop](https://x.example/crop/)");
  });

  it("puts a space between neighbouring links, images and labels, and none before punctuation", () => {
    expect(bodyOf('<p><img src="/a.png" alt="A"><img src="/b.png" alt="B"><span>Before</span><span>After</span></p>')).toBe("![A](https://x.example/a.png) ![B](https://x.example/b.png) Before After\n");
    expect(bodyOf("<p>See <b>this</b><span>, then</span> x<sup>2</sup></p>")).toBe("See **this**, then x2\n");
  });

  it("never adds a space inside code", () => {
    expect(bodyOf("<pre><code><span>let</span><span>ter</span></code></pre>")).toContain("letter");
  });

  it("makes links to a part of the page and relative links absolute, and leaves other schemes alone", () => {
    expect(bodyOf('<p><a href="#faq">FAQ</a> <a href="next/">Next</a> <a href="mailto:contact@x.example">Mail</a></p>')).toBe("[FAQ](https://x.example/p/#faq) [Next](https://x.example/p/next/) [Mail](mailto:contact@x.example)\n");
  });

  it("keeps the parts of a card link apart", () => {
    expect(bodyOf('<a href="/g/"><img src="/a.png" alt="A"><div><h3>Sizes</h3><p>Up to 25 MP.</p><span>6 min</span></div></a>')).toBe("[![A](https://x.example/a.png) Sizes Up to 25 MP. 6 min](https://x.example/g/)\n");
  });

  it("keeps code marks in a table, without escapes inside them", () => {
    expect(bodyOf("<table><tr><th>Type</th></tr><tr><td><code>**bold** a|b</code></td></tr></table>")).toContain("| `**bold** a\\|b` |");
    expect(bodyOf("<table><tr><th>Name</th></tr><tr><td><code>MAIN</code></td></tr></table>")).toContain("| `MAIN` |");
  });

  it("marks the question of a details element", () => {
    expect(bodyOf("<details><summary>Is it free?</summary><p>Yes.</p></details>")).toBe("**Is it free?**\n\nYes.\n");
  });
});

describe("a tool note per language", () => {
  const tool = "<main><h1>T</h1><div data-tool><input></div></main>";
  const notes = { en: "Open {url} to use it.", pt: "Abra {url} para usar." };

  beforeEach(() => {
    page("index.html", { lang: "en", canonical: "https://x.example/", main: tool });
    page("404.html", { lang: "en", main: "<main><h1>Not here</h1></main>" });
  });

  it("gives each page the note in its own language, a region falling back to its language", () => {
    page("pt/index.html", { lang: "pt-BR", canonical: "https://x.example/pt/", main: tool });
    writeMarkdownTwins(dir, { toolNote: notes });
    expect(read("index.md")).toContain("Open <https://x.example/> to use it.");
    expect(read("pt/index.md")).toContain("Abra <https://x.example/pt/> para usar.");
  });

  it("fails on a page in a language without a note, naming both", () => {
    page("es/index.html", { lang: "es", canonical: "https://x.example/es/", main: tool });
    expect(() => writeMarkdownTwins(dir, { toolNote: notes })).toThrow(/\/es\/.*"es"/);
  });

  it("fails when one note lost the {url} the others have", () => {
    expect(() => writeMarkdownTwins(dir, { toolNote: { ...notes, pt: "Abra a página." } })).toThrow(/"pt".*\{url\}/);
  });
});
