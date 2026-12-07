import assert from "node:assert/strict";
import test from "node:test";
import { BadRequestException } from "@nestjs/common";
import { assertStrongPassword } from "../src/auth/password-policy.js";

test("password policy accepts a long passphrase with three character groups", () => {
  assert.doesNotThrow(() => assertStrongPassword("Long-enough-password1!"));
  assert.doesNotThrow(() => assertStrongPassword("Mañana-con-café-42"));
});

test("password policy rejects short, weak, and oversized passwords", () => {
  assert.throws(() => assertStrongPassword("short"), /at least 12 characters/i);
  assert.throws(() => assertStrongPassword("a-lowercase-passphrase"), /3 of these/i);
  assert.throws(() => assertStrongPassword("A1!" + "a".repeat(4096)), BadRequestException);
});
