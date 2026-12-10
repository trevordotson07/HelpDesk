import { google, microsoft, type OidcOptions, type OidcProviderConfig } from "@nestjs/authentication";
import { createPrivateKey, sign as signJwt, type KeyObject } from "node:crypto";

function configuredValue(name: string): string {
  return process.env[name]?.trim() ?? "";
}

const providers: Record<string, OidcProviderConfig> = {};
const baseUrl = (configuredValue("APP_BASE_URL") || "http://localhost:8080").replace(/\/+$/, "");

const googleClientId = configuredValue("GOOGLE_CLIENT_ID");
const googleClientSecret = configuredValue("GOOGLE_CLIENT_SECRET");
if (googleClientId || googleClientSecret) {
  if (!googleClientId || !googleClientSecret) {
    throw new Error("Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable Google sign-in.");
  }
  providers.google = google({ clientId: googleClientId, clientSecret: googleClientSecret });
}

const microsoftClientId = configuredValue("MICROSOFT_CLIENT_ID");
const microsoftClientSecret = configuredValue("MICROSOFT_CLIENT_SECRET");
const microsoftTenantId = configuredValue("MICROSOFT_TENANT_ID");
if (microsoftClientId || microsoftClientSecret || microsoftTenantId) {
  if (!microsoftClientId || !microsoftClientSecret || !microsoftTenantId) {
    throw new Error("Set MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET, and MICROSOFT_TENANT_ID to enable Microsoft sign-in.");
  }
  providers.microsoft = microsoft({
    clientId: microsoftClientId,
    clientSecret: microsoftClientSecret,
    tenant: microsoftTenantId,
  });
}

const appleClientId = configuredValue("APPLE_SERVICES_ID");
const appleTeamId = configuredValue("APPLE_TEAM_ID");
const appleKeyId = configuredValue("APPLE_KEY_ID");
const applePrivateKeyBase64 = configuredValue("APPLE_PRIVATE_KEY_BASE64").replace(/\s+/g, "");
const hasAppleSetting = Boolean(appleClientId || appleTeamId || appleKeyId || applePrivateKeyBase64);
let appleSigningKey: KeyObject | undefined;

if (hasAppleSetting) {
  if (!appleClientId || !appleTeamId || !appleKeyId || !applePrivateKeyBase64) {
    throw new Error("Set APPLE_SERVICES_ID, APPLE_TEAM_ID, APPLE_KEY_ID, and APPLE_PRIVATE_KEY_BASE64 together to enable Apple sign-in.");
  }
  if (!/^[A-Z0-9]{10}$/.test(appleTeamId) || !/^[A-Z0-9]{10}$/.test(appleKeyId)) {
    throw new Error("APPLE_TEAM_ID and APPLE_KEY_ID must be the 10-character identifiers from your Apple Developer account.");
  }
  let appleUrl: URL;
  try {
    appleUrl = new URL(baseUrl);
  } catch {
    throw new Error("Apple sign-in requires APP_BASE_URL to be an HTTPS address with a registered domain.");
  }
  if (appleUrl.protocol !== "https:" || appleUrl.hostname === "localhost" || appleUrl.hostname.includes(":") || /^\d+(?:\.\d+){3}$/.test(appleUrl.hostname)) {
    throw new Error("Apple sign-in requires APP_BASE_URL to be an HTTPS address with a registered domain, not localhost or an IP address.");
  }
  if (process.env.SESSION_COOKIE_SECURE === "false") {
    throw new Error("Set SESSION_COOKIE_SECURE=true when Apple sign-in is enabled; Apple callbacks require secure cross-site cookies.");
  }
  try {
    appleSigningKey = createPrivateKey(Buffer.from(applePrivateKeyBase64, "base64"));
    if (appleSigningKey.asymmetricKeyType !== "ec" || appleSigningKey.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
      throw new Error("The key must use the P-256 curve.");
    }
  } catch {
    throw new Error("APPLE_PRIVATE_KEY_BASE64 must be the base64-encoded P-256 .p8 private key from Apple Developer.");
  }
}

const providerNames = [...Object.keys(providers), ...(appleSigningKey ? ["apple"] : [])];

export function createAppleClientSecret(): string {
  if (!appleSigningKey) throw new Error("Apple sign-in is not configured.");
  const issuedAt = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "ES256", kid: appleKeyId, typ: "JWT" })).toString("base64url");
  const claims = Buffer.from(JSON.stringify({
    iss: appleTeamId,
    iat: issuedAt,
    exp: issuedAt + 15 * 60,
    aud: "https://appleid.apple.com",
    sub: appleClientId,
  })).toString("base64url");
  const input = `${header}.${claims}`;
  const signature = signJwt("sha256", Buffer.from(input), { key: appleSigningKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `${input}.${signature}`;
}

export function configuredAppleClientId(): string | null {
  return appleSigningKey && appleClientId ? appleClientId : null;
}

export const oidcOptions: OidcOptions = {
  callbackUrl: `${baseUrl}/api/auth/oidc/:provider/callback`,
  redirectAfterLogin: "/?oauth=login",
  transactionTtl: "10m",
  cookie: {
    secure: process.env.SESSION_COOKIE_SECURE !== "false",
    path: "/",
  },
  providers,
};

export function configuredOidcProviders(): string[] {
  return providerNames;
}
