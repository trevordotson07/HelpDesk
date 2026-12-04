import { join, resolve } from "node:path";

const defaultMaxAttachmentBytes = 10 * 1024 * 1024;
const configuredMaxAttachmentBytes = Number(process.env.ATTACHMENT_MAX_BYTES);

export const maxAttachmentsPerUpload = 5;
export const maxAttachmentBytes = Number.isSafeInteger(configuredMaxAttachmentBytes) && configuredMaxAttachmentBytes > 0
  ? configuredMaxAttachmentBytes
  : defaultMaxAttachmentBytes;
export const attachmentStorageDirectory = resolve(process.env.ATTACHMENT_STORAGE_DIR || join(process.cwd(), "data", "attachments"));
export const attachmentTemporaryDirectory = join(attachmentStorageDirectory, ".tmp");

const configuredAllowedTypes = (process.env.ATTACHMENT_ALLOWED_TYPES ?? "*")
  .split(",")
  .map((type) => type.trim().toLowerCase())
  .filter(Boolean);

export function isAttachmentTypeAllowed(contentType: string): boolean {
  return configuredAllowedTypes.includes("*") || configuredAllowedTypes.includes(contentType.toLowerCase());
}

export function safeContentType(value: string): string {
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(value) ? value : "application/octet-stream";
}

export function safeOriginalName(value: string): string {
  const filename = value.replace(/\\/g, "/").split("/").pop() ?? "";
  const sanitized = filename.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 255);
  return sanitized || "attachment";
}
