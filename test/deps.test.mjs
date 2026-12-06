import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const kit = path.resolve(import.meta.dirname, "..");
let dir = "";

function file(rel, body) {
  const full = path.join(dir, rel);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, body);
}

function project(sourceDirs) {
  file("package.json", JSON.stringify({ name: "fixture", private: true, dependencies: { astro: "7.0.0" } }));
  file("tsconfig.json", JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["./*"] } } }));
  file("site-kit.config.json", JSON.stringify({ sourceDirs }));
  file(".dependency-cruiser.cjs", `module.exports = {
  forbidden: [
    { name: "no-circular", severity: "error", from: {}, to: { circular: true } },
    { name: "not-to-unresolvable", severity: "error", from: {}, to: { couldNotResolve: true, pathNot: "^astro:" } },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: { extensions: [".ts", ".tsx", ".js", ".mjs", ".astro"] },
  },
};
`);
  symlinkSync(path.join(kit, "node_modules"), path.join(dir, "node_modules"), "junction");
}

function deps() {
  return spawnSync(process.execPath, [path.join(kit, "bin/site-kit.mjs"), "deps"], { cwd: dir, encoding: "utf8" });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "kit-deps-"));
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

// Spawns dependency-cruiser: about 4 s alone, past the 5 s default when the whole suite runs in parallel.
describe("site-kit deps", { timeout: 20_000 }, () => {
  it("resolves imports into a source dir outside src", () => {
    project(["src", "lib", "components"]);
    file("src/pages/index.astro", "---\nimport { greet } from \"@/lib/greet\";\nimport Card from \"@/components/card.astro\";\n---\n<Card>{greet()}</Card>\n");
    file("lib/greet.ts", "export const greet = () => \"hi\";\n");
    file("components/card.astro", "---\nimport { greet } from \"@/lib/greet\";\n---\n<p>{greet()}</p>\n");
    const result = deps();
    expect(result.stdout + result.stderr).not.toContain("not-to-unresolvable");
    expect(result.status).toBe(0);
  });

  it("checks the code in those dirs too", () => {
    project(["src", "lib"]);
    file("src/pages/index.astro", "---\nimport { a } from \"@/lib/a\";\n---\n<p>{a}</p>\n");
    file("lib/a.ts", "import { b } from \"./b\";\nexport const a = b;\n");
    file("lib/b.ts", "import { a } from \"./a\";\nexport const b = a;\n");
    const result = deps();
    expect(result.stdout).toContain("no-circular");
    expect(result.status).not.toBe(0);
  });

  it("resolves imports into a folder that isn't cruised", () => {
    project(["src", "lib"]);
    file("src/pages/index.astro", "---\nimport { name } from \"@/lib/name\";\n---\n<p>{name}</p>\n");
    file("lib/name.ts", "import data from \"@/mobile/data.json\";\nimport { limit } from \"../mobile/limit\";\nexport const name = data.name + limit;\n");
    file("mobile/data.json", "{ \"name\": \"app\" }\n");
    file("mobile/limit.ts", "export const limit = 1;\n");
    const result = deps();
    expect(result.stdout + result.stderr).not.toContain("not-to-unresolvable");
    expect(result.status).toBe(0);
  });

  it("skips a source dir that doesn't exist", () => {
    project(["src", "content"]);
    file("src/pages/index.astro", "---\nconst x = 1;\n---\n<p>{x}</p>\n");
    expect(deps().status).toBe(0);
  });
});
