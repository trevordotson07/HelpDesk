import { access, chmod, copyFile, cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const supportedTargets = new Set([
  "linux/amd64",
  "linux/arm64",
  "darwin/amd64",
  "darwin/arm64",
  "windows/amd64",
  "windows/arm64",
]);

function parseArguments(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith("--") || index + 1 >= argv.length) {
      throw new Error("Usage: node scripts/package-setup.mjs --os <linux|darwin|windows> --arch <amd64|arm64> --binary <path> --output-dir <path>");
    }
    values.set(key.slice(2), argv[index + 1]);
    index += 1;
  }
  return values;
}

async function copyRequired(relativePath, destinationRoot) {
  const source = path.join(root, relativePath);
  const destination = path.join(destinationRoot, relativePath);
  await mkdir(path.dirname(destination), { recursive: true });
  await cp(source, destination, { recursive: true, errorOnExist: true, force: false });
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const goos = args.get("os");
  const goarch = args.get("arch");
  const binaryArgument = args.get("binary");
  const outputArgument = args.get("output-dir");
  const target = `${goos}/${goarch}`;
  if (!supportedTargets.has(target)) {
    throw new Error(`Unsupported launcher target: ${target}`);
  }
  if (!binaryArgument || !outputArgument) {
    throw new Error("Both --binary and --output-dir are required.");
  }

  const binary = path.resolve(binaryArgument);
  await access(binary);
  const packageJson = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  const packageName = `helpdesk-${packageJson.version}-${goos}-${goarch}`;
  const outputRoot = path.resolve(outputArgument);
  const packageRoot = path.join(outputRoot, packageName);
  await mkdir(outputRoot, { recursive: true });
  try {
    await access(packageRoot);
    throw new Error(`Package output already exists: ${packageRoot}`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const stagingRoot = await mkdtemp(path.join(outputRoot, `.${packageName}-`));
  try {
    const rootFiles = [
      ".dockerignore",
      ".env.production.example",
      "LICENSE",
      "SECURITY.md",
      "THIRD_PARTY_NOTICES.md",
      "compose.yaml",
      "package.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
    ];
    const apiFiles = ["Dockerfile", "dev.mjs", "package.json", "tsconfig.json", "src", "migrations"];
    const webFiles = ["Dockerfile", "index.html", "nginx.conf", "package.json", "tsconfig.json", "vite.config.ts", "src", "public"];
    for (const item of rootFiles) await copyRequired(item, stagingRoot);
    for (const item of ["backup.mjs", "scheduled-backup.mjs", "check-uui-contrast.mjs", "copy-web-runtime-licenses.mjs"]) {
      await copyRequired(path.join("scripts", item), stagingRoot);
    }
    for (const item of apiFiles) await copyRequired(path.join("apps", "api", item), stagingRoot);
    for (const item of webFiles) await copyRequired(path.join("apps", "web", item), stagingRoot);
    await copyRequired(path.join("apps", "backup", "Dockerfile"), stagingRoot);
    await copyRequired(path.join("docs", "SETUP.md"), stagingRoot);
    await copyRequired(path.join("docs", "NGINX_PROXY_MANAGER.md"), stagingRoot);
    await copyRequired(path.join("docs", "BACKUP_RESTORE.md"), stagingRoot);
    for (const item of ["DIRECTORY_SYNC.md", "EXTERNAL_SIGN_IN.md", "INBOUND_EMAIL.md", "TEAMS_NOTIFICATIONS.md", "FEATURES.md"]) await copyRequired(path.join("docs", item), stagingRoot);
    for (const item of ["lambda_function.py", "README.md"]) await copyRequired(path.join("integrations", "ses-inbound", item), stagingRoot);
    await copyFile(
      path.join(root, "apps", "setup", "web", "INTER-LICENSE.txt"),
      path.join(stagingRoot, "INTER-LICENSE.txt"),
    );
    await writeFile(
      path.join(stagingRoot, "README.md"),
      [
        "# HelpDesk: Tech Ticketing Platform",
        "",
        "This platform bundle includes the Go setup launcher, the application sources, and the Docker Compose configuration.",
        "",
        "If HelpDesk helps your team, you can leave a tip to support its development on [Ko-fi](https://ko-fi.com/trevordotson71575).",
        "",
        "## First run",
        "",
        "Start with START-HERE.txt. The setup app checks for a compatible container runtime, creates the local server configuration, starts HelpDesk, and displays the one-time token needed to create the first administrator. Keep the generated .env file and that token private.",
        "For the full platform-by-platform installation guide, see docs/SETUP.md.",
        "See THIRD_PARTY_NOTICES.md and INTER-LICENSE.txt for third-party runtime notices.",
        "",
        "Docker Desktop is optional. Internet exposure is optional and is not configured automatically. If you choose to publish the app, read docs/NGINX_PROXY_MANAGER.md.",
        "",
        "## Windows deployment",
        "",
        "Windows deployment has not been tested; development has been done on macOS.",
        "",
        "## Data",
        "",
        "PostgreSQL and attachments use persistent Docker volumes on this server. `docker compose down` keeps these volumes; `docker compose down -v` deletes them and all stored data.",
        "See docs/BACKUP_RESTORE.md for cross-platform backup and restore steps.",
        "",
        "## License",
        "",
        "GNU Affero General Public License version 3 only. See LICENSE.",
        "Third-party components retain their own terms; see THIRD_PARTY_NOTICES.md.",
        "",
      ].join("\n"),
      { flag: "wx", mode: 0o644 },
    );

    const executableName = goos === "windows" ? "helpdesk-setup.exe" : "helpdesk-setup";
    const executablePath = path.join(stagingRoot, executableName);
    await copyFile(binary, executablePath);
    if (goos !== "windows") await chmod(executablePath, 0o755);
    await writeFile(
      path.join(stagingRoot, "PACKAGE-INFO.txt"),
      [
        "HelpDesk: Tech Ticketing Platform",
        `Version: ${packageJson.version}`,
        `Setup launcher target: ${target}`,
        "This package contains the self-hosted application sources needed by Docker Compose.",
        "The setup launcher and the compose.yaml file must stay in the same extracted folder.",
        "Licensed under the GNU Affero General Public License version 3 only; see LICENSE.",
        "Third-party notices are in THIRD_PARTY_NOTICES.md; the Inter font license is in INTER-LICENSE.txt.",
        "Do not copy a populated .env file into a public release archive.",
        "",
      ].join("\n"),
      { flag: "wx", mode: 0o644 },
    );
    await writeFile(
      path.join(stagingRoot, "START-HERE.txt"),
      [
        "HelpDesk: Tech Ticketing Platform — setup",
        "",
        "1. Extract the complete folder and keep the launcher beside compose.yaml.",
        goos === "windows"
          ? "2. Run helpdesk-setup.exe. A local setup page opens in your browser."
          : "2. Open Terminal in this folder and run ./helpdesk-setup. A local setup page opens in your browser.",
        "3. Follow the page to check your container runtime and choose the app address and port.",
        "4. Start HelpDesk. The setup page reports progress and shows a one-time token for the first administrator.",
        "5. Keep the generated .env file and setup token private. Use the token once in the app to create the first admin account.",
        "",
        "Windows deployment has not been tested; development has been done on macOS.",
        "",
        "Internet exposure is optional and is not configured by the setup app. For organizations that choose to publish the app, read docs/NGINX_PROXY_MANAGER.md.",
        "Docker Desktop is optional. If no compatible runtime is installed, the setup page provides supported download or installation guidance.",
        "",
      ].join("\n"),
      { flag: "wx", mode: 0o644 },
    );
    await rename(stagingRoot, packageRoot);
  } catch (error) {
    await rm(stagingRoot, { recursive: true, force: true });
    throw error;
  }
  console.log(`Prepared ${packageRoot}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
