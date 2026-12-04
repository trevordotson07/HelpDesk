import { BadRequestException, Body, Controller, Get, HttpCode, Post, UnauthorizedException } from "@nestjs/common";
import { CurrentUser, MfaService, Public, SignInService } from "@nestjs/authentication";
import { Throttle, minutes } from "@nestjs/throttler";
import type { AuthUser } from "./auth.types.js";
import { MfaPolicyService } from "./mfa-policy.service.js";
import { UserRepository } from "./user.repository.js";

@Controller("auth/mfa")
export class MfaController {
  constructor(
    private readonly mfa: MfaService,
    private readonly signIn: SignInService,
    private readonly policy: MfaPolicyService,
    private readonly users: UserRepository,
  ) {}

  @Get("status")
  status(@CurrentUser() user: AuthUser) {
    return this.policy.status(user);
  }

  @Post("enroll")
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: minutes(15) } })
  enroll(@CurrentUser() user: AuthUser) {
    return this.mfa.enroll(user.id, user.email);
  }

  @Post("confirm")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: minutes(15) } })
  async confirm(@CurrentUser("id") userId: string, @Body() body: unknown): Promise<{ recoveryCodes: string[] }> {
    const code = parseTotpCode(body);
    if (!(await this.signIn.confirmMfa(userId, code))) throw new UnauthorizedException("That authenticator code was not accepted. Try the current six-digit code.");
    return { recoveryCodes: await this.mfa.generateRecoveryCodes(userId) };
  }

  @Public()
  @Post("verify")
  @HttpCode(200)
  @Throttle({ default: { limit: 15, ttl: minutes(15) } })
  async verify(@Body() body: unknown): Promise<{ mfa: "verified"; user: AuthUser }> {
    const factor = parseSignInFactor(body);
    const issued = await this.signIn.completeMfa(factor);
    if (!issued) throw new UnauthorizedException("That code was not accepted. Try again or use a recovery code.");
    const user = await this.users.findActiveById(issued.session.userId);
    if (!user) throw new UnauthorizedException("This account is no longer active.");
    return { mfa: "verified", user };
  }
}

function parseTotpCode(body: unknown): string {
  if (!isRecord(body) || typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) {
    throw new BadRequestException("Enter the current six-digit authenticator code.");
  }
  return body.code;
}

function parseSignInFactor(body: unknown): { code?: string; recoveryCode?: string } {
  if (!isRecord(body)) throw new BadRequestException("Enter an authenticator code or recovery code.");
  const code = body.code;
  const recoveryCode = body.recoveryCode;
  if (typeof code === "string" && /^\d{6}$/.test(code) && recoveryCode === undefined) return { code };
  if (typeof recoveryCode === "string" && recoveryCode.trim().length >= 6 && recoveryCode.trim().length <= 32 && code === undefined) {
    return { recoveryCode: recoveryCode.trim() };
  }
  throw new BadRequestException("Enter one six-digit authenticator code or one recovery code.");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
