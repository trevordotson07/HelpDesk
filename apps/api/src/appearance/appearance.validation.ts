import { BadRequestException } from "@nestjs/common";
import type { OrganizationBranding } from "./appearance.types.js";

export function parseOrganizationBranding(value: unknown): OrganizationBranding {
  if (!isRecord(value)) throw new BadRequestException("Choose valid organization branding.");
  const name = typeof value.name === "string" ? value.name.trim() : "";
  if (!name || name.length > 120) {
    throw new BadRequestException("Organization name is required and must be 120 characters or fewer.");
  }

  return {
    name,
    logoUrl: parseLogoUrl(value.logoUrl),
    brandColor: parseBrandColor(value.brandColor),
    defaultTheme: parseOrganizationTheme(value.defaultTheme),
  };
}

export function parseOrganizationTheme(value: unknown): "light" | "dark" {
  if (value !== "light" && value !== "dark") {
    throw new BadRequestException("Choose light or dark as the organization theme default.");
  }
  return value;
}

function parseLogoUrl(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") {
    throw new BadRequestException("Logo location must be a URL or a root-relative path of 500 characters or fewer.");
  }
  const candidate = value.trim();
  if (/^data:image\/(?:webp|png|jpeg);base64,[a-z0-9+/]+=*$/i.test(candidate)) {
    const payload = candidate.slice(candidate.indexOf(",") + 1);
    if (candidate.length > 90_000 || Buffer.from(payload, "base64").byteLength > 65 * 1024) {
      throw new BadRequestException("Uploaded logo images must be 65 KiB or smaller after compression.");
    }
    return candidate;
  }
  if (candidate.length > 500) {
    throw new BadRequestException("Logo location must be a URL or a root-relative path of 500 characters or fewer.");
  }
  if (candidate.startsWith("/") && !candidate.startsWith("//")) return candidate;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new BadRequestException("Use an http:// or https:// logo URL, or a root-relative path.");
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.username || parsed.password) {
    throw new BadRequestException("Logo URL must use http:// or https:// and must not include credentials.");
  }
  return parsed.href;
}

function parseBrandColor(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value.trim())) {
    throw new BadRequestException("Brand color must be a six-digit hex color such as #58bce8.");
  }
  return value.trim().toLowerCase();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
