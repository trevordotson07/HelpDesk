import { BadRequestException, NotFoundException } from "@nestjs/common";

export interface SavedReplyInput {
  name: string;
  body: string;
  visibility: "public" | "internal";
}

export const SAVED_REPLY_PLACEHOLDERS = ["requester_name", "ticket_number", "ticket_title", "team_name"] as const;

export function parseSavedReplyInput(value: unknown): SavedReplyInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException("Enter the saved reply name and message.");
  }
  const record = value as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const body = typeof record.body === "string" ? record.body.trim() : "";
  const visibility = record.visibility === undefined ? "public" : record.visibility;
  if (!name || name.length > 80) throw new BadRequestException("Saved reply name is required and must be 80 characters or fewer.");
  if (!body || body.length > 10_000) throw new BadRequestException("Saved reply message is required and must be 10,000 characters or fewer.");
  if (visibility !== "public" && visibility !== "internal") throw new BadRequestException("Choose whether this saved reply is public or internal.");
  const placeholderPattern = /\{\{\s*([a-z_]+)\s*\}\}/gi;
  const placeholders = [...body.matchAll(placeholderPattern)].map((match) => (match[1] ?? "").toLowerCase());
  if (placeholders.some((placeholder) => !(SAVED_REPLY_PLACEHOLDERS as readonly string[]).includes(placeholder))) {
    throw new BadRequestException(`Use only these placeholders: ${SAVED_REPLY_PLACEHOLDERS.map((placeholder) => `{{${placeholder}}}`).join(", ")}.`);
  }
  const withoutPlaceholders = body.replace(placeholderPattern, "");
  if (withoutPlaceholders.includes("{{") || withoutPlaceholders.includes("}}")) {
    throw new BadRequestException("Placeholders must use the documented {{value}} format.");
  }
  return { name, body, visibility };
}

export function parseSavedReplyId(value: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new NotFoundException("Saved reply not found.");
  }
  return value;
}
