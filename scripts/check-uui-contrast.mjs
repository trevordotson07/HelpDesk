import { readFile } from "node:fs/promises";

const themePath = new URL("../apps/web/src/untitled-ui-theme.css", import.meta.url);
const css = await readFile(themePath, "utf8");

function readBlock(selector) {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Missing Untitled UI theme block: ${selector}`);
  const open = css.indexOf("{", start);
  let depth = 1;
  for (let index = open + 1; index < css.length; index += 1) {
    if (css[index] === "{") depth += 1;
    if (css[index] === "}") depth -= 1;
    if (depth === 0) return css.slice(open + 1, index);
  }
  throw new Error(`Unclosed Untitled UI theme block: ${selector}`);
}

function readVariables(block) {
  return new Map([...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)]
    .map(([, name, value]) => [name, value.trim()]));
}

function parseHex(value, label) {
  const normalized = value.trim().toLowerCase();
  const match = normalized.match(/^#([\da-f]{3}|[\da-f]{6})$/i);
  if (!match) throw new Error(`${label} must resolve to a hex color; received ${value}`);
  const digits = match[1].length === 3
    ? [...match[1]].map((digit) => digit + digit).join("")
    : match[1];
  return [0, 2, 4].map((offset) => Number.parseInt(digits.slice(offset, offset + 2), 16) / 255);
}

function luminance(rgb) {
  const channels = rgb.map((channel) => channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

const tokens = readVariables(readBlock(":root"));
const themes = [
  ["light app", ".app-shell", "--uui-brand-700"],
  ["dark app", ".app-shell.theme-dark", "--uui-brand-600"],
  ["light authentication", ".auth-page", "--uui-brand-700"],
  ["dark authentication", ".auth-page.theme-dark", "--uui-brand-600"],
];

for (const [label, selector, expectedBackground] of themes) {
  const variables = readVariables(readBlock(selector));
  const primary = variables.get("--primary");
  const foreground = variables.get("--primary-contrast");
  const backgroundToken = primary?.match(/^var\((--[\w-]+)\)$/)?.[1];
  if (backgroundToken !== expectedBackground) {
    throw new Error(`${label} primary must use ${expectedBackground}; received ${primary ?? "no --primary"}`);
  }
  if (!foreground) throw new Error(`${label} is missing --primary-contrast`);
  const foregroundColor = parseHex(foreground, `${label} foreground`);
  const backgroundColor = parseHex(tokens.get(backgroundToken), `${label} background`);
  const foregroundLuminance = luminance(foregroundColor);
  const backgroundLuminance = luminance(backgroundColor);
  const ratio = (Math.max(foregroundLuminance, backgroundLuminance) + 0.05)
    / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
  if (ratio < 4.5) {
    throw new Error(`${label} primary contrast is ${ratio.toFixed(2)}:1; WCAG AA requires 4.5:1`);
  }
  console.log(`UUI ${label} primary contrast: ${ratio.toFixed(2)}:1 (AA pass)`);
}
