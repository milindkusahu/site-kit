import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const cli = fileURLToPath(new URL("../bin/site-kit.mjs", import.meta.url));

function project(files) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "rules-"));
  mkdirSync(path.join(dir, "src", "styles"), { recursive: true });
  mkdirSync(path.join(dir, "content"));
  writeFileSync(path.join(dir, "site-kit.config.json"), "{}");
  writeFileSync(path.join(dir, "src", "styles", "tokens.css"), ":root { --color-fg: currentColor; }\n");
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return spawnSync(process.execPath, [cli, "rules"], { cwd: dir, encoding: "utf8" });
}

const article = (eol) =>
  ["---", "title: Compress PNG files", "description: A short guide.", "---", "", `${"word ".repeat(40).trim()}.`, "", "A short second paragraph.", ""].join(eol);

describe("site-kit rules: paragraph length", () => {
  it("treats the first paragraph after front matter as the lede with LF line endings", () => {
    expect(project({ "content/lf.md": article("\n") }).status).toBe(0);
  });

  it("does the same with CRLF line endings (files saved on Windows)", () => {
    const run = project({ "content/crlf.md": article("\r\n") });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });

  it("strips front matter from a file saved as UTF-8 with BOM", () => {
    const BOM = String.fromCharCode(0xfeff);
    const run = project({ "content/bom.md": `${BOM}${article("\r\n")}` });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });

  it("strips front matter whose closing --- ends the file", () => {
    const run = project({ "content/only.md": ["---", "title: Compress PNG files", `description: ${"word ".repeat(60).trim()}.`, "---"].join("\n") });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });

  it("still fails a long paragraph after the lede", () => {
    const run = project({ "content/long.md": article("\r\n").replace("A short second paragraph.", `${"word ".repeat(40).trim()}.`) });
    expect(run.stderr).toContain("Paragraph has 40 words (max 30)");
  });
});

describe("site-kit rules: ignoreDirs", () => {
  function vendored(config) {
    const dir = mkdtempSync(path.join(os.tmpdir(), "rules-ignore-"));
    mkdirSync(path.join(dir, "src", "styles"), { recursive: true });
    mkdirSync(path.join(dir, "src", "lib", "engine"), { recursive: true });
    writeFileSync(path.join(dir, "site-kit.config.json"), JSON.stringify(config));
    writeFileSync(path.join(dir, "src", "styles", "tokens.css"), ":root { --color-fg: currentColor; }\n");
    writeFileSync(path.join(dir, "src", "lib", "engine", "frames.ts"), 'export const FRAME = "— x —";\n');
    writeFileSync(path.join(dir, "src", "lib", "page.ts"), 'export const ok = "fine";\n');
    return spawnSync(process.execPath, [cli, "rules"], { cwd: dir, encoding: "utf8" });
  }

  it("checks a vendored folder by default", () => {
    const run = vendored({});
    expect(run.stderr).toContain("src/lib/engine/frames.ts:1  Em dash");
    expect(run.status).not.toBe(0);
  });

  it("skips a folder listed in ignoreDirs, with or without a trailing slash", () => {
    expect(vendored({ ignoreDirs: ["src/lib/engine"] }).status).toBe(0);
    expect(vendored({ ignoreDirs: ["src/lib/engine/"] }).status).toBe(0);
  });

  it("does not skip a sibling whose name only starts the same", () => {
    expect(vendored({ ignoreDirs: ["src/lib/eng"] }).status).not.toBe(0);
  });

  it("still checks files outside the ignored folder", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "rules-ignore-out-"));
    mkdirSync(path.join(dir, "src", "styles"), { recursive: true });
    writeFileSync(path.join(dir, "site-kit.config.json"), JSON.stringify({ ignoreDirs: ["src/lib/engine"] }));
    writeFileSync(path.join(dir, "src", "styles", "tokens.css"), ":root { --color-fg: currentColor; }\n");
    writeFileSync(path.join(dir, "src", "page.ts"), 'export const t = "a — b";\n');
    const run = spawnSync(process.execPath, [cli, "rules"], { cwd: dir, encoding: "utf8" });
    expect(run.stderr).toContain("src/page.ts:1  Em dash");
  });
});

describe("site-kit rules: overscroll-behavior", () => {
  const css = (text) => project({ "src/styles/sheet.css": text });

  it("allows contain on an open modal dialog and its backdrop, nested or not", () => {
    const run = css(".fg {\n  .sheet:modal {\n    padding: 0;\n    overscroll-behavior: contain;\n  }\n  .sheet::backdrop {\n    overflow: hidden;\n    overscroll-behavior: contain;\n  }\n}\ndialog:modal { overscroll-behavior: contain; }\n");
    expect(run.stdout + run.stderr).not.toContain("overscroll");
    expect(run.status).toBe(0);
  });

  it("still fails contain anywhere else, including after a modal rule", () => {
    const run = css("dialog:modal { overscroll-behavior: contain; }\n.list { max-height: 50vh; overscroll-behavior-y: contain; }\n");
    expect(run.status).not.toBe(0);
    expect(run.stdout + run.stderr).toContain("sheet.css:2");
  });
});


describe("site-kit rules: several token files (1.32.0+)", () => {
  function themed(config, files) {
    const dir = mkdtempSync(path.join(os.tmpdir(), "rules-tokens-"));
    mkdirSync(path.join(dir, "src", "styles"), { recursive: true });
    writeFileSync(path.join(dir, "site-kit.config.json"), JSON.stringify({ tokensFile: "src/styles/app.css", ...config }));
    writeFileSync(path.join(dir, "src", "styles", "app.css"), ":root { --color-fg: var(--color-neutral-900); }\n");
    writeFileSync(path.join(dir, "src", "styles", "palette.css"), "@theme { --color-neutral-900: rgb(23 23 23); }\n");
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
    return spawnSync(process.execPath, [cli, "rules"], { cwd: dir, encoding: "utf8" });
  }

  it("fails a palette file and its tokens when only one token file is named", () => {
    const run = themed({}, {});
    expect(run.stderr).toContain("src/styles/palette.css:1  Hard-coded colour");
    expect(run.stderr).toContain("--color-neutral-900 isn't defined in src/styles/app.css");
  });

  it("accepts literals in, and tokens from, every listed file", () => {
    const run = themed({ tokensFile: ["src/styles/app.css", "src/styles/palette.css"] }, {});
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });

  it("still fails a literal colour or an undefined token outside the listed files", () => {
    const run = themed({ tokensFile: ["src/styles/app.css", "src/styles/palette.css"] }, { "src/card.css": ".c { color: #123456; background: var(--color-nope); }\n" });
    expect(run.stderr).toContain("src/card.css:1  Hard-coded colour #123456. Use a token from src/styles/app.css, src/styles/palette.css.");
    expect(run.stderr).toContain("--color-nope isn't defined in src/styles/app.css, src/styles/palette.css");
  });
});

describe("site-kit rules: uiDirs (1.32.0+)", () => {
  function ui(config, text) {
    const dir = mkdtempSync(path.join(os.tmpdir(), "rules-ui-"));
    mkdirSync(path.join(dir, "src", "styles"), { recursive: true });
    mkdirSync(path.join(dir, "src", "ui"), { recursive: true });
    writeFileSync(path.join(dir, "site-kit.config.json"), JSON.stringify(config));
    writeFileSync(path.join(dir, "src", "styles", "tokens.css"), ":root { --color-fg: currentColor; }\n");
    writeFileSync(path.join(dir, "src", "ui", "menu.tsx"), text);
    return spawnSync(process.execPath, [cli, "rules"], { cwd: dir, encoding: "utf8" });
  }
  const long = 'export const M = () => <span className="a b c d e f" />;\n';

  it("fails a long inline class list by default", () => {
    expect(ui({}, long).stderr).toContain("src/ui/menu.tsx:1  6 inline classes");
  });

  it("skips only the class count in a folder listed in uiDirs", () => {
    expect(ui({ uiDirs: ["src/ui/"] }, long).status).toBe(0);
  });

  it("still checks colours and banned classes in a uiDirs folder", () => {
    const run = ui({ uiDirs: ["src/ui"] }, 'export const M = () => <span className="a b c d rounded-lg" style={{ color: "#abcdef" }} />;\n');
    expect(run.stderr).toContain("Class 'rounded-lg' bypasses the tokens");
    expect(run.stderr).toContain("Hard-coded colour #abcdef");
    expect(run.stderr).not.toContain("inline classes");
  });
});

describe("site-kit rules: fluid sizes built from tokens", () => {
  const css = (decl) => ({ "src/styles/wordmark.css": `.mark { ${decl} }\n` });

  it("passes a min()/clamp() whose fixed bounds are tokens and whose fluid part is a container unit", () => {
    const run = project(css("font-size: min(clamp(var(--text-mark-min), 16cqw, var(--text-mark-max)), calc(var(--mark-cqw) * 1cqw));"));
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });

  it("passes a clamp() of tokens and viewport units", () => {
    expect(project(css("font-size: clamp(var(--text-lg), 2vw + var(--text-sm), var(--text-2xl));")).status).toBe(0);
  });

  it("still fails a min()/clamp() with a literal length in it", () => {
    const run = project(css("font-size: min(clamp(3rem, 16cqw, 11rem), calc(var(--mark-cqw) * 1cqw));"));
    expect(run.stderr).toContain("Literal font-size: min(clamp(3rem");
  });

  it("still fails a literal length hidden in a var() fallback", () => {
    expect(project(css("font-size: clamp(var(--a, 12px), 2vw, var(--b));")).stderr).toContain("Literal font-size");
  });

  it("still fails a plain literal size", () => {
    expect(project(css("font-size: 13px;")).stderr).toContain("Literal font-size: 13px");
  });
});
