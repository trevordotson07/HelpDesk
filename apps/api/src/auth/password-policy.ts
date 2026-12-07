import { BadRequestException } from "@nestjs/common";

const MIN_PASSWORD_CHARACTERS = 12;
const MAX_PASSWORD_BYTES = 4096;

export function assertStrongPassword(password: string, label = "password"): void {
  const characterCount = Array.from(password).length;
  if (characterCount < MIN_PASSWORD_CHARACTERS || Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) {
    throw new BadRequestException(`Use a ${label} with at least ${MIN_PASSWORD_CHARACTERS} characters and at most 4 KiB.`);
  }

  const characterGroups = [
    /\p{Lu}/u.test(password),
    /\p{Ll}/u.test(password),
    /\p{N}/u.test(password),
    /[^\p{L}\p{N}\s]/u.test(password),
  ].filter(Boolean).length;
  if (characterGroups < 3) {
    throw new BadRequestException(`Use a ${label} with at least 12 characters and at least 3 of these: uppercase, lowercase, number, and symbol.`);
  }
}
