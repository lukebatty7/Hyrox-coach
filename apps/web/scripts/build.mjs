// Bundles src/main.js (+ engine + COROS mapper/parsers) into one self-contained
// dist/index.html, ready to publish as a Claude artifact or open locally.
import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const pkg = (name) => fileURLToPath(new URL(`../../../packages/${name}/src/index.ts`, import.meta.url));

const out = await build({
  entryPoints: [root("src/main.js")],
  bundle: true,
  format: "iife",
  target: "es2020",
  minify: process.argv.includes("--minify"),
  write: false,
  alias: { "@hyrox-coach/engine": pkg("engine"), "@hyrox-coach/coros": pkg("coros") },
  legalComments: "none",
});

const js = out.outputFiles[0].text.replaceAll("</script", "<\\/script");
const css = await readFile(root("src/styles.css"), "utf8");
const html = (await readFile(root("src/index.html"), "utf8"))
  .replace("/*__CSS__*/", css)
  .replace("/*__JS__*/", js);

await mkdir(root("dist"), { recursive: true });
await writeFile(root("dist/index.html"), html);
console.log(`dist/index.html  ${(html.length / 1024).toFixed(0)} KB`);
