import assert from "node:assert/strict";
import fs from "node:fs";

// L'image web de production (Dockerfile.web) copie les fichiers un par un.
// Chaque fichier livré par le build mobile doit aussi être copié, sinon la PWA
// publique répond 404 sur un script ou une feuille de style.
const dockerfile = fs.readFileSync(new URL("../Dockerfile.web", import.meta.url), "utf8");
const build = fs.readFileSync(new URL("../tools/build-mobile.mjs", import.meta.url), "utf8");

const copied = new Set(
  dockerfile
    .split("\n")
    .filter(line => line.startsWith("COPY ") && !line.includes("--from"))
    .flatMap(line => line.slice(5).trim().split(/\s+/).slice(0, -1))
);
const listed = [...build.slice(build.indexOf("const files = ["), build.indexOf("];")).matchAll(/"([^"]+)"/g)].map(match => match[1]);

assert.ok(listed.length > 10, "liste du build mobile introuvable");
const missing = listed.filter(file => !copied.has(file));
assert.deepEqual(missing, [], `fichiers absents de Dockerfile.web : ${missing.join(", ")}`);
assert.ok(copied.has("assets/fonts/"), "les polices doivent être copiées dans l'image web");

console.log("Web image smoke tests passed.");
