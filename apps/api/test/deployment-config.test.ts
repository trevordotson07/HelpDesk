import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const repositoryRoot = resolve(process.cwd(), "../..");

test("production Compose passes optional MFA configuration to the API", () => {
  const compose = readFileSync(resolve(repositoryRoot, "compose.yaml"), "utf8");
  const productionEnvironment = readFileSync(resolve(repositoryRoot, ".env.production.example"), "utf8");
  const apiBlock = compose.match(/^  api:\n([\s\S]*?)(?=^  [a-z][a-z0-9_-]*:\n|^volumes:\n)/m)?.[1];

  assert.ok(apiBlock, "production Compose defines an API service");
  assert.match(apiBlock, /^      TOTP_ENCRYPTION_KEY: \$\{TOTP_ENCRYPTION_KEY:-\}$/m);
  assert.match(apiBlock, /^      MFA_ISSUER: \$\{MFA_ISSUER:-HelpDesk\}$/m);
  assert.match(productionEnvironment, /^TOTP_ENCRYPTION_KEY=$/m);
  assert.match(productionEnvironment, /^MFA_ISSUER=HelpDesk$/m);
  assert.match(productionEnvironment, /Keep this key stable after users enroll\./);
});
