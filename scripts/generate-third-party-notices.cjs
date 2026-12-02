#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");

if (process.argv.includes("--help")) {
  console.log("Generate license and notice texts from an installed npm dependency tree.\n" +
    "Usage: node scripts/generate-third-party-notices.cjs <node_modules> <output>\n" +
    "Reads package manifests and local license/notice files; writes one Markdown file.\n" +
    "No network or credentials are used. Both paths are required; no environment overrides.\n" +
    "Example: node scripts/generate-third-party-notices.cjs build/runtime/node_modules build/NOTICES.md");
  process.exit(0);
}
const [modulesPath, outputPath, ...extra] = process.argv.slice(2);
if (!modulesPath || !outputPath || extra.length) {
  console.error("Usage: generate-third-party-notices.cjs <node_modules> <output> (see --help)");
  process.exit(2);
}

const packages = new Map();

function readLicenseText(packagePath) {
  const texts = [];
  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory() && entry.name !== "node_modules") visit(file);
      else if (entry.isFile() && /^(?:licen[cs]e|copying|notice|copyright)(?:[._-].*)?$/i.test(entry.name)) {
        texts.push(`${path.relative(packagePath, file)}\n\n${fs.readFileSync(file, "utf8").trim()}`);
      }
    }
  }
  visit(packagePath);
  return texts.join("\n\n");
}

function licenseName(manifest) {
  const value = manifest.license || manifest.licenses;
  const names = (Array.isArray(value) ? value : [value])
    .map(item => typeof item === "string" ? item : item?.type).filter(Boolean);
  return names.join(" OR ") || "See bundled license text";
}
const cell = value => String(value).replaceAll("|", "\\|").replace(/[\r\n]+/g, " ");

function collect(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === ".bin") continue;
    const entryPath = path.join(directory, entry.name);
    if (entry.name.startsWith("@")) {
      collect(entryPath);
      continue;
    }
    const manifestPath = path.join(entryPath, "package.json");
    if (!fs.existsSync(manifestPath)) continue;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (manifest.name && manifest.version) {
      packages.set(`${manifest.name}@${manifest.version}`, {
        name: manifest.name,
        version: manifest.version,
        license: licenseName(manifest),
        repository: typeof manifest.repository === "string" ? manifest.repository : manifest.repository?.url || "",
        licenseText: readLicenseText(entryPath)
      });
    }
    const nested = path.join(entryPath, "node_modules");
    if (fs.existsSync(nested)) collect(nested);
  }
}

collect(modulesPath);
const lines = [
  "# Third-party runtime notices",
  "",
  "This plugin bundles Crossnote and its npm dependency tree. The exact dependency integrity data is in runtime/package-lock.json.",
  "",
  "| Package | Version | License | Repository |",
  "| --- | --- | --- | --- |"
];
for (const item of [...packages.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))) {
  lines.push(`| ${[item.name, item.version, item.license, item.repository].map(cell).join(" | ")} |`);
}
lines.push("", "See MARKDOWN_INTERACT_NOTICES.md for PlantUML, diagram assets, source archives and additional attribution.", "");

const licenseGroups = new Map();
for (const item of packages.values()) {
  if (!item.licenseText) continue;
  const group = licenseGroups.get(item.licenseText) || [];
  group.push(`${item.name}@${item.version}`);
  licenseGroups.set(item.licenseText, group);
}
lines.push("## Bundled npm license texts", "");
for (const [licenseText, names] of [...licenseGroups.entries()].sort((a, b) => a[1][0].localeCompare(b[1][0]))) {
  lines.push(`### ${names.join(", ")}`, "", "```text", licenseText, "```", "");
}
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, lines.join("\n"), "utf8");
