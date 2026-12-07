import type { CSSProperties } from "react";

export function brandAccentStyles(color: string | null): CSSProperties | undefined {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return undefined;
  let channels = [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16) / 255);
  const linear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  const luminance = () => channels.reduce((sum, value, index) => sum + linear(value) * [0.2126, 0.7152, 0.0722][index]!, 0);
  while (1.05 / (luminance() + 0.05) < 4.5 && channels.some((value) => value > 0)) {
    channels = channels.map((value) => value * 0.88);
  }
  const strong = `#${channels.map((value) => Math.round(value * 255).toString(16).padStart(2, "0")).join("")}`;
  const hover = `#${channels.map((value) => Math.round(value * 0.84 * 255).toString(16).padStart(2, "0")).join("")}`;
  return { "--brand-accent": color, "--brand-accent-strong": strong, "--brand-accent-hover": hover, "--primary": strong } as CSSProperties;
}
