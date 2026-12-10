import { Body, Controller, Get, Param, Post, Query, Redirect, Req, Res } from "@nestjs/common";
import { OidcService, Public, SessionService, type OidcRequest } from "@nestjs/authentication";
import { configuredOidcProviders } from "./oidc-config.js";
import { UserRepository } from "./user.repository.js";
import { AuthService } from "./auth.service.js";
import { MfaPolicyService } from "./mfa-policy.service.js";
import { AppleAuthService, type AppleFinishResult } from "./apple-auth.service.js";

interface OidcHttpRequest extends OidcRequest {
  headers: Record<string, string | string[] | undefined>;
}

interface OidcRedirectResult {
  url: string;
  cookies: string[];
}

interface OidcHttpResponse {
  setHeader(name: string, value: string | string[]): unknown;
  appendHeader(name: string, value: string): unknown;
}

function readOidcSessionCookie(cookies: string[]): string | undefined {
  return cookies.find((value) => !value.startsWith("oidc_tx=") && !value.startsWith("__Host-oidc_tx="));
}

@Public()
@Controller("auth/oidc")
export class OidcController {
  constructor(
    private readonly oidc: OidcService,
    private readonly apple: AppleAuthService,
    private readonly sessions: SessionService,
    private readonly users: UserRepository,
    private readonly auth: AuthService,
    private readonly mfaPolicy: MfaPolicyService,
  ) {}

  @Get("providers")
  providers(): { providers: string[] } {
    return { providers: configuredOidcProviders() };
  }

  @Get(":provider/start")
  @Redirect()
  async start(
    @Param("provider") provider: string,
    @Req() request: OidcHttpRequest,
    @Res({ passthrough: true }) response: OidcHttpResponse,
  ): Promise<{ url: string }> {
    if (provider === "apple") {
      const result = await this.apple.start(request, false);
      response.setHeader("Set-Cookie", result.cookies);
      return { url: result.url };
    }
    const result = await this.oidc.start(provider, { request }) as OidcRedirectResult;
    return { url: result.url };
  }

  @Get(":provider/link")
  @Redirect()
  async link(
    @Param("provider") provider: string,
    @Req() request: OidcHttpRequest,
    @Res({ passthrough: true }) response: OidcHttpResponse,
  ): Promise<{ url: string }> {
    if (provider === "apple") {
      const result = await this.apple.start(request, true);
      response.setHeader("Set-Cookie", result.cookies);
      return { url: result.url };
    }
    const result = await this.oidc.start(provider, { link: true, redirectTo: "/?oauth=linked", request }) as OidcRedirectResult;
    return { url: result.url };
  }

  @Get(":provider/callback")
  @Redirect()
  async callback(
    @Param("provider") provider: string,
    @Query() query: Record<string, unknown>,
    @Req() request: OidcHttpRequest,
  ): Promise<{ url: string }> {
    if (provider === "apple") return { url: "/?oauth=failed" };
    try {
      const result = await this.oidc.finish(provider, query, { request }) as OidcRedirectResult;
      if (new URL(result.url, "http://localhost").searchParams.get("oauth") === "linked") return { url: result.url };
      const sessionCookie = readOidcSessionCookie(result.cookies);
      const token = sessionCookie ? this.sessions.tokenFrom({ headers: { cookie: sessionCookie }, method: "GET" }) : undefined;
      return this.afterSignIn(token);
    } catch {
      return { url: "/?oauth=failed" };
    }
  }

  @Post(":provider/callback")
  @Redirect()
  async postCallback(
    @Param("provider") provider: string,
    @Body() body: unknown,
    @Req() request: OidcHttpRequest,
    @Res({ passthrough: true }) response: OidcHttpResponse,
  ): Promise<{ url: string }> {
    if (provider !== "apple") return { url: "/?oauth=failed" };
    const params = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
    try {
      const result: AppleFinishResult = await this.apple.finish(params, request);
      if (new URL(result.url, "http://localhost").searchParams.get("oauth") === "linked") return { url: result.url };
      const token = result.sessionCookie
        ? this.sessions.tokenFrom({ headers: { cookie: result.sessionCookie }, method: "GET" })
        : undefined;
      return this.afterSignIn(token);
    } catch {
      return { url: "/?oauth=failed" };
    } finally {
      for (const cookie of this.apple.clearCookies()) response.appendHeader("Set-Cookie", cookie);
    }
  }

  private async afterSignIn(token: string | undefined): Promise<{ url: string }> {
    const session = token ? await this.sessions.validate(token) : null;
    if (!session) return { url: "/?oauth=failed" };
    await this.auth.markSignedIn(session.userId);
    if (session.mfa === "pending") return { url: "/?oauth=mfa-verify" };
    const user = await this.users.findActiveById(session.userId);
    if (!user) return { url: "/?oauth=failed" };
    return { url: await this.mfaPolicy.requiresEnrollment(user) ? "/?oauth=mfa-enroll" : "/?oauth=login" };
  }
}
