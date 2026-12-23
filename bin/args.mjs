export function distFor(args) {
  const i = args.indexOf("--dist");
  if (i >= 0) {
    if (!args[i + 1] || args[i + 1].startsWith("--")) throw new Error("--dist needs a folder: --dist <folder> (the folder the audited build was written to).");
    return args[i + 1];
  }
  return args.includes("--held") ? "dist-held" : "dist";
}
