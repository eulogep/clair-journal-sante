import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const output = join(root, "www");
const files = [
  "index.html",
  "styles.css",
  "share.css",
  "mobile.css",
  "theme-fil.css",
  "api-client.js",
  "progress-photos.js",
  "progress-charts.js",
  "ai-summaries.js",
  "barcode-polyfill-loader.js",
  "barcode-scanner.js",
  "app.js",
  "studio.js",
  "rythme.js",
  "fil-loom.js",
  "vault.html",
  "vault.js",
  "boot.js",

  "manifest.webmanifest",
  "icon.svg",
  "service-worker.js"
];

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

for (const file of files) {
  const destination = join(output, file);
  await mkdir(dirname(destination), { recursive: true });
  await cp(join(root, file), destination);
}

await cp(join(root, "vendor", "barcode"), join(output, "vendor", "barcode"), {
  recursive: true
});
await cp(join(root, "assets", "fonts"), join(output, "assets", "fonts"), {
  recursive: true
});

const indexPath = join(output, "index.html");
const index = await readFile(indexPath, "utf8");
await writeFile(
  indexPath,
  index.replace(
    "</head>",
    "  <meta name=\"mobile-web-app-capable\" content=\"yes\">\n</head>"
  ),
  "utf8"
);

console.log(`Interface mobile générée dans ${output}`);
