import { access, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "apps", "web", "dist");
const webRequire = createRequire(path.join(root, "apps", "web", "package.json"));
const reactDOMRequire = createRequire(webRequire.resolve("react-dom"));
const packages = [
  { name: "@fontsource-variable/inter", require: webRequire },
  { name: "lucide-react", require: webRequire },
  { name: "react", require: webRequire },
  { name: "react-dom", require: webRequire },
  { name: "scheduler", require: reactDOMRequire },
];

async function findPackage(entry, expectedName) {
  let directory = path.dirname(entry);
  while (true) {
    const manifestPath = path.join(directory, "package.json");
    try {
      const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      if (manifest.name === expectedName) return { directory, manifest };
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const parent = path.dirname(directory);
    if (parent === directory) throw new Error(`Could not locate package metadata for ${expectedName}.`);
    directory = parent;
  }
}

async function findLicense(directory, name) {
  for (const fileName of ["LICENSE", "LICENSE.txt", "LICENSE.md", "LICENCE"]) {
    const candidate = path.join(directory, fileName);
    try {
      await access(candidate);
      return candidate;
    } catch {}
  }
  throw new Error(`Could not find the license file for ${name}.`);
}

const licenseDirectory = path.join(dist, "licenses");
await mkdir(licenseDirectory, { recursive: true });
const entries = [];

for (const item of packages) {
  const entry = item.require.resolve(item.name);
  const { directory, manifest } = await findPackage(entry, item.name);
  const licensePath = await findLicense(directory, item.name);
  const outputName = `${item.name.replace(/^@/, "").replaceAll("/", "-")}-${manifest.version}.txt`;
  await copyFile(licensePath, path.join(licenseDirectory, outputName));
  entries.push({ name: manifest.name, version: manifest.version, license: manifest.license ?? "See included license", outputName });
}

const notice = [
  "# Third-party notices",
  "",
  "This web distribution includes third-party runtime code and the Inter Variable font. Their licenses remain separate from HelpDesk's AGPL-3.0-only license.",
  "The complete license texts are in the `licenses/` directory.",
  "",
  "| Package | Version | License | License text |",
  "| --- | --- | --- | --- |",
  ...entries.map((entry) => `| ${entry.name} | ${entry.version} | ${entry.license} | [licenses/${entry.outputName}](licenses/${entry.outputName}) |`),
  "",
  "## Untitled UI icon subset",
  "The web app includes a curated subset of Untitled UI Community icons supplied with this project. Their SVG strokes inherit the active theme through `currentColor`; the icon subset is credited to Untitled UI.",
  "Figma Community files are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) unless the creator adds further terms. See [Figma Community copyright and licensing](https://help.figma.com/hc/en-us/articles/360042296374-Figma-Community-copyright-and-licensing) and [Untitled UI free icons](https://www.untitledui.com/resources/icons).",
  "",
].join("\n");

await writeFile(path.join(dist, "THIRD_PARTY_NOTICES.md"), notice, { flag: "w", mode: 0o644 });
