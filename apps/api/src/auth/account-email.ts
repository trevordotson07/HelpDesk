import { normalizeIp } from "@nestjs/throttler";

interface RequestLike {
  body?: unknown;
  ip?: string;
}

export function accountEmail(request: RequestLike): string {
  const body = request.body;
  const email = body && typeof body === "object" ? (body as Record<string, unknown>).email : undefined;
  return typeof email === "string" ? email.trim().normalize("NFC").toLowerCase() : "";
}

export function accountEmailAndIp(request: RequestLike): string {
  return `${accountEmail(request)}|${normalizeIp(request.ip ?? "")}`;
}
