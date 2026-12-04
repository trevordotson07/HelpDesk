import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [binaryArgument, expectedOS, expectedArchitecture] = process.argv.slice(2);
if (!binaryArgument || !["darwin", "linux", "windows"].includes(expectedOS) || !expectedArchitecture) {
  throw new Error("Usage: node scripts/setup-launcher-smoke.mjs <launcher> <darwin|linux|windows> <amd64|arm64>");
}

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const launcherEnvironment = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "path"),
);
launcherEnvironment.PATH = "";
const launcher = spawn(resolve(binaryArgument), [], {
  cwd: repositoryRoot,
  env: launcherEnvironment,
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
let launchError;
launcher.stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
launcher.stderr.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
launcher.once("error", (error) => { launchError = error; });
const exited = once(launcher, "exit");

try {
  let baseUrl = "";
  for (let attempt = 0; attempt < 100; attempt += 1) {
    baseUrl = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0] ?? "";
    if (baseUrl) break;
    if (launchError) throw new Error(`Could not start ${expectedOS} setup launcher: ${launchError.message}`);
    if (launcher.exitCode !== null) throw new Error(`${expectedOS} launcher exited early: ${output}`);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  }
  assert.ok(baseUrl, `${expectedOS} launcher did not publish its loopback URL: ${output}`);

  const page = await fetch(baseUrl);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /<title>HelpDesk setup<\/title>/);
  assert.match(html, /Inter font license/);
  assert.match(html, /localhost works only on this computer/);
  assert.match(html, /192\.168\.1\.25:8080/);
  assert.match(page.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.equal(page.headers.get("cache-control"), "no-store");

  const fontLicenseResponse = await fetch(`${baseUrl}/assets/INTER-LICENSE.txt`);
  assert.equal(fontLicenseResponse.status, 200);
  assert.match(await fontLicenseResponse.text(), /SIL OPEN FONT LICENSE Version 1\.1/i);

  const statusResponse = await fetch(`${baseUrl}/api/status`);
  const status = await statusResponse.json();
  assert.equal(statusResponse.status, 200);
  assert.equal(status.platform, expectedOS);
  assert.equal(status.architecture, expectedArchitecture);
  if (expectedOS === "linux") {
    assert.equal(status.runtimeOffer.canDownload, false);
    assert.match(status.runtimeOffer.guideUrl, /^https:\/\/docs\.docker\.com\/engine\/install\//);
  } else {
    assert.equal(status.runtimeOffer.canDownload, true);
    const installGuide = expectedOS === "darwin"
      ? "https://docs.docker.com/desktop/setup/install/mac-install/"
      : "https://docs.docker.com/desktop/setup/install/windows-install/";
    assert.equal(status.runtimeOffer.guideUrl, installGuide);
    assert.equal(status.runtimeOffer.licenseUrl, "https://docs.docker.com/subscription-billing/desktop-license/");
    assert.match(status.runtimeOffer.licenseNotice, /fewer than 250 employees/i);
    assert.match(status.runtimeOffer.licenseNotice, /less than US \$10 million/i);
    assert.match(status.runtimeOffer.licenseNotice, /government entities need a paid subscription/i);
  }

  const rejectedWrite = await fetch(`${baseUrl}/api/runtime/download`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://attacker.invalid",
      "X-Setup-Token": "invalid",
    },
    body: "{}",
  });
  assert.equal(rejectedWrite.status, 403);

  const stylesheet = await fetch(`${baseUrl}/assets/styles.css`);
  assert.equal(stylesheet.status, 200);
  assert.match(await stylesheet.text(), /--uui/);
  console.log(`${expectedOS}/${expectedArchitecture} setup launcher smoke passed: loopback wizard, runtime guidance, UUI assets, security headers, and rejected cross-origin write.`);
} finally {
  if (launcher.exitCode === null) launcher.kill("SIGTERM");
  await Promise.race([exited, new Promise((resolvePromise) => setTimeout(resolvePromise, 2_000))]);
  if (launcher.exitCode === null) launcher.kill("SIGKILL");
}
