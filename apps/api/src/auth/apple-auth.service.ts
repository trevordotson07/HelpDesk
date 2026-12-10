import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { JwtVerifier, JwksClient, SessionService, SignInService, type OAuthTokens, type OidcProfile, type OidcRequest } from "@nestjs/authentication";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { configuredAppleClientId, createAppleClientSecret } from "./oidc-config.js";
import { PostgresOidcStateStore } from "./postgres-oidc-state.store.js";
import { ExternalIdentitiesService } from "./external-identities.service.js";

export const APPLE_TRANSACTION_COOKIE = "__Host-apple-oidc-tx";
export const APPLE_LINK_SESSION_COOKIE = "__Host-apple-link-session";
const appleIssuer = "https://appleid.apple.com";
const appleAuthorizationEndpoint = "https://appleid.apple.com/auth/authorize";
const appleTokenEndpoint = "https://appleid.apple.com/auth/token";
const appleJwksUri = "https://appleid.apple.com/auth/keys";
const transactionTtlMs = 10 * 60 * 1000;

interface AppleRequest extends OidcRequest {
  headers: Record<string, string | string[] | undefined>;
}

interface AppleStartResult {
  url: string;
  cookies: string[];
}

export interface AppleFinishResult {
  url: string;
  sessionCookie?: string;
}

function headerValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function readCookie(header: string, name: string): string | undefined {
  for (const item of header.split(";")) {
    const separator = item.indexOf("=");
    if (separator < 0 || item.slice(0, separator).trim() !== name) continue;
    const value = item.slice(separator + 1).trim();
    try { return decodeURIComponent(value); } catch { return value; }
  }
  return undefined;
}

function cookie(name: string, value: string, maxAge: number): string {
  return `${name}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=None`;
}

function constantTimeMatch(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function verifiedAppleEmail(claims: Record<string, unknown>): boolean {
  return claims.email_verified === true || claims.email_verified === "true";
}

function appleUserDisplayName(value: unknown): string | undefined {
  let user: unknown = value;
  if (typeof value === "string") {
    try { user = JSON.parse(value) as unknown; } catch { return undefined; }
  }
  if (!user || typeof user !== "object" || Array.isArray(user)) return undefined;
  const name = (user as { name?: unknown }).name;
  if (!name || typeof name !== "object" || Array.isArray(name)) return undefined;
  const record = name as { firstName?: unknown; lastName?: unknown };
  const parts = [record.firstName, record.lastName]
    .filter((part): part is string => typeof part === "string")
    .map((part) => part.trim())
    .filter(Boolean);
  const displayName = parts.join(" ").slice(0, 100);
  return displayName || undefined;
}

@Injectable()
export class AppleAuthService {
  private readonly jwks = new JwksClient(appleJwksUri, { cacheTtl: "1h", cooldown: "30s", timeout: "5s" });
  private verifier?: JwtVerifier;

  constructor(
    private readonly states: PostgresOidcStateStore,
    private readonly sessions: SessionService,
    private readonly signIn: SignInService,
    private readonly identities: ExternalIdentitiesService,
  ) {}

  async start(request: AppleRequest, link: boolean): Promise<AppleStartResult> {
    const clientId = configuredAppleClientId();
    if (!clientId) throw new NotFoundException();

    let linkedSession: { userId: string; sessionId: string } | undefined;
    let linkSessionToken: string | undefined;
    if (link) {
      if (headerValue(request.headers["sec-fetch-site"]) === "cross-site") {
        throw new ForbiddenException("Cross-site account linking is not allowed.");
      }
      linkSessionToken = this.sessions.tokenFrom(request);
      const session = await this.sessions.validate(linkSessionToken);
      if (!session || session.mfa === "pending") throw new UnauthorizedException("Sign in before connecting Apple.");
      linkedSession = { userId: session.userId, sessionId: session.id };
    }

    const binding = randomBytes(32).toString("base64url");
    const state = createHash("sha256").update(binding).digest("base64url");
    const nonce = randomBytes(32).toString("base64url");
    const createdAt = new Date();
    await this.states.saveOidcState({
      state,
      provider: "apple",
      nonce,
      // Apple's web authorization endpoint does not support PKCE.
      codeVerifier: "",
      ...(link ? { redirectTo: "/?oauth=linked" } : {}),
      createdAt,
      expiresAt: new Date(createdAt.getTime() + transactionTtlMs),
      ...(linkedSession ? { link: linkedSession } : {}),
    });

    const authorizationUrl = new URL(appleAuthorizationEndpoint);
    authorizationUrl.searchParams.set("client_id", clientId);
    authorizationUrl.searchParams.set("redirect_uri", this.callbackUrl());
    authorizationUrl.searchParams.set("response_type", "code");
    authorizationUrl.searchParams.set("scope", "openid email name");
    authorizationUrl.searchParams.set("response_mode", "form_post");
    authorizationUrl.searchParams.set("state", state);
    authorizationUrl.searchParams.set("nonce", nonce);

    const cookies = [cookie(APPLE_TRANSACTION_COOKIE, binding, transactionTtlMs / 1000)];
    if (linkSessionToken) cookies.push(cookie(APPLE_LINK_SESSION_COOKIE, linkSessionToken, transactionTtlMs / 1000));
    return { url: authorizationUrl.toString(), cookies };
  }

  async finish(params: Record<string, unknown>, request: AppleRequest): Promise<AppleFinishResult> {
    const state = typeof params.state === "string" ? params.state : "";
    const cookieHeader = headerValue(request.headers.cookie);
    const binding = readCookie(cookieHeader, APPLE_TRANSACTION_COOKIE);
    if (!state || !binding || !constantTimeMatch(createHash("sha256").update(binding).digest("base64url"), state)) {
      throw new BadRequestException("Apple sign-in state did not match this browser.");
    }

    const transaction = await this.states.consumeOidcState(state);
    if (!transaction || transaction.provider !== "apple" || transaction.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException("Apple sign-in expired. Start again.");
    }
    if (typeof params.error === "string") throw new UnauthorizedException("Apple sign-in was cancelled or declined.");
    const code = typeof params.code === "string" ? params.code : "";
    if (!code) throw new BadRequestException("Apple did not return an authorization code.");

    const tokenResponse = await this.exchangeCode(code);
    const idToken = typeof tokenResponse.id_token === "string" ? tokenResponse.id_token : "";
    if (!idToken) throw new UnauthorizedException("Apple did not return an identity token.");
    const claims = await this.idTokenVerifier().verify(idToken);
    if (typeof claims.sub !== "string" || !claims.sub || typeof claims.nonce !== "string"
      || !transaction.nonce || !constantTimeMatch(claims.nonce, transaction.nonce)) {
      throw new UnauthorizedException("Apple identity verification failed.");
    }

    const profile: OidcProfile = {
      provider: "apple",
      subject: claims.sub,
      email: typeof claims.email === "string" ? claims.email : undefined,
      name: appleUserDisplayName(params.user),
      emailVerified: verifiedAppleEmail(claims),
      claims,
    };
    const tokens: OAuthTokens = { accessToken: typeof tokenResponse.access_token === "string" ? tokenResponse.access_token : "" };

    if (transaction.link) {
      const sessionToken = readCookie(cookieHeader, APPLE_LINK_SESSION_COOKIE);
      const session = await this.sessions.validate(sessionToken);
      if (!session || session.mfa === "pending" || session.id !== transaction.link.sessionId || session.userId !== transaction.link.userId) {
        throw new UnauthorizedException("Your session changed before Apple could be connected. Sign in and try again.");
      }
      const linked = await this.identities.resolveUser(profile, tokens, { linkTo: { id: transaction.link.userId } });
      if (!linked || linked.id !== transaction.link.userId) throw new ForbiddenException("This Apple account is already linked elsewhere.");
      return { url: "/?oauth=linked" };
    }

    const user = await this.identities.resolveUser(profile, tokens, {});
    if (!user) throw new ForbiddenException("This Apple account is not linked or is not allowed to create an account.");
    const issued = await this.signIn.signIn(user.id, { method: "oidc:apple" });
    return { url: "/?oauth=login", sessionCookie: issued.cookie };
  }

  clearCookies(): string[] {
    return [
      cookie(APPLE_TRANSACTION_COOKIE, "", 0),
      cookie(APPLE_LINK_SESSION_COOKIE, "", 0),
    ];
  }

  private callbackUrl(): string {
    const baseUrl = (process.env.APP_BASE_URL?.trim() || "http://localhost:8080").replace(/\/+$/, "");
    return `${baseUrl}/api/auth/oidc/apple/callback`;
  }

  private idTokenVerifier(): JwtVerifier {
    const clientId = configuredAppleClientId();
    if (!clientId) throw new NotFoundException();
    this.verifier ??= new JwtVerifier({
      jwks: this.jwks,
      algorithms: ["RS256"],
      issuer: appleIssuer,
      audience: clientId,
      required: ["exp", "iat", "sub"],
      clockTolerance: "30s",
    });
    return this.verifier;
  }

  private async exchangeCode(code: string): Promise<Record<string, unknown>> {
    const clientId = configuredAppleClientId();
    if (!clientId) throw new NotFoundException();
    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: this.callbackUrl(),
      client_id: clientId,
      client_secret: createAppleClientSecret(),
    });
    const response = await fetch(appleTokenEndpoint, {
      method: "POST",
      redirect: "error",
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
    const payload = await response.json().catch(() => null) as unknown;
    if (!response.ok || !payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new UnauthorizedException("Apple could not validate this sign-in. Try again.");
    }
    return payload as Record<string, unknown>;
  }
}
