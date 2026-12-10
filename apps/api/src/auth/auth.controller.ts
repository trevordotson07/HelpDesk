import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, Res, UnauthorizedException } from "@nestjs/common";
import {
  CurrentUser,
  Public,
  SessionService,
  SignInService,
  type SessionRecord,
} from "@nestjs/authentication";
import { Throttle, minutes } from "@nestjs/throttler";
import type { AuthUser, ThemePreference } from "./auth.types.js";
import { accountEmail, accountEmailAndIp } from "./account-email.js";
import { AuthService, validateBootstrapInput, validateProfileInput, validateSignupInput } from "./auth.service.js";
import { AccountInvitationsService, parseAcceptInvitation } from "./account-invitations.service.js";
import { PasswordResetService, parseCompletePasswordReset, parseRequestPasswordReset } from "./password-reset.service.js";
import { MfaPolicyService } from "./mfa-policy.service.js";
import { assertStrongPassword } from "./password-policy.js";
import { UserRepository } from "./user.repository.js";
import { ExternalIdentitiesService } from "./external-identities.service.js";

export interface AuthEntryResponse {
  user?: AuthUser;
  mfaRequired?: true;
  mfaSetupRequired?: true;
}

interface SignInBody {
  email: string;
  password: string;
}

interface SessionRequest {
  headers: Record<string, string | string[] | undefined>;
  method?: string;
}

interface CookieResponse {
  appendHeader(name: string, value: string): void;
}

const userIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseSignInBody(body: unknown): SignInBody {
  if (!body || typeof body !== "object") throw new UnauthorizedException("Invalid email or password.");
  const record = body as Record<string, unknown>;
  const email = typeof record.email === "string" ? record.email.trim().normalize("NFC").toLowerCase() : "";
  const password = typeof record.password === "string" ? record.password : "";
  if (!email || email.length > 254 || !password || Buffer.byteLength(password, "utf8") > 4096) {
    throw new UnauthorizedException("Invalid email or password.");
  }
  return { email, password };
}

function parseThemePreference(body: unknown): ThemePreference {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequestException("Choose a valid appearance preference.");
  }
  const preference = (body as Record<string, unknown>).themePreference;
  if (preference !== "organization" && preference !== "device" && preference !== "light" && preference !== "dark") {
    throw new BadRequestException("Choose the organization default, device default, light, or dark theme.");
  }
  return preference;
}

@Controller("auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly signIn: SignInService,
    private readonly invitations: AccountInvitationsService,
    private readonly passwordReset: PasswordResetService,
    private readonly mfaPolicy: MfaPolicyService,
    private readonly sessions: SessionService,
    private readonly users: UserRepository,
    private readonly externalIdentities: ExternalIdentitiesService,
  ) {}

  @Public()
  @Get("registration-policy")
  getPublicRegistrationPolicy(): Promise<{ enabled: boolean; allowedEmailDomains: string[] }> {
    return this.auth.publicSignupPolicy();
  }

  @Public()
  @Post("sign-in")
  @HttpCode(200)
  @Throttle({
    default: { limit: 30, ttl: minutes(15) },
    account: { limit: 5, ttl: minutes(15), getTracker: accountEmailAndIp },
  })
  async signInWithPassword(@Body() body: unknown): Promise<AuthEntryResponse> {
    const input = parseSignInBody(body);
    const user = await this.auth.verifyCredentials(input.email, input.password);
    if (!user) throw new UnauthorizedException("Invalid email or password.");
    return this.completeSignIn(user);
  }

  @Public()
  @Post("sign-up")
  @HttpCode(200)
  @Throttle({
    default: { limit: 10, ttl: minutes(15) },
    email: { limit: 3, ttl: minutes(60), getTracker: accountEmail },
  })
  async signUp(@Body() body: unknown): Promise<AuthEntryResponse> {
    const user = await this.auth.signup(validateSignupInput(body));
    return this.completeSignIn(user);
  }

  @Public()
  @Post("accept-invitation")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: minutes(15) } })
  async acceptInvitation(@Body() body: unknown): Promise<AuthEntryResponse> {
    const user = await this.invitations.accept(parseAcceptInvitation(body));
    return this.completeSignIn(user);
  }

  @Public()
  @Post("request-password-reset")
  @HttpCode(200)
  @Throttle({
    default: { limit: 10, ttl: minutes(60) },
    email: { limit: 3, ttl: minutes(60), getTracker: accountEmail },
  })
  requestPasswordReset(@Body() body: unknown): Promise<{ message: string }> {
    return this.passwordReset.request(parseRequestPasswordReset(body).email);
  }

  @Public()
  @Post("reset-password")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: minutes(15) } })
  async resetPassword(@Body() body: unknown): Promise<{ success: true }> {
    await this.passwordReset.complete(parseCompletePasswordReset(body));
    return { success: true };
  }

  @Get("me")
  getCurrentUser(@CurrentUser() user: AuthUser): { user: AuthUser } {
    return { user };
  }

  @Patch("theme-preference")
  @HttpCode(200)
  async updateThemePreference(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const themePreference = parseThemePreference(body);
    await this.auth.updateThemePreference(user.id, themePreference);
    return { themePreference };
  }

  @Patch("profile")
  @HttpCode(200)
  async updateProfile(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return { user: await this.auth.updateProfile(user.id, validateProfileInput(body)) };
  }

  @Get("account-methods")
  getAccountMethods(@CurrentUser() user: AuthUser) {
    return this.externalIdentities.listMethods(user.id);
  }

  @Delete("account-methods/:provider")
  @HttpCode(200)
  async disconnectProvider(@CurrentUser() user: AuthUser, @Param("provider") provider: string) {
    await this.externalIdentities.removeProvider(user.id, provider);
    return this.externalIdentities.listMethods(user.id);
  }

  @Post("set-password")
  @HttpCode(200)
  async setPassword(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<AuthEntryResponse> {
    const password = parseNewPassword(body);
    return this.completeSignIn(await this.auth.setPassword(user.id, password));
  }

  @Post("remember-account")
  @HttpCode(200)
  async rememberCurrentAccount(
    @CurrentUser() user: AuthUser,
    @Req() request: SessionRequest,
    @Res({ passthrough: true }) response: CookieResponse,
  ): Promise<{ user: Pick<AuthUser, "id" | "email" | "displayName"> }> {
    const current = await this.currentSession(user, request);
    const name = accountCookieName(user.id);
    const existing = await this.sessions.validate(readCookie(request.headers.cookie, name));
    if (existing?.userId !== user.id) {
      const saved = await this.sessions.create(user.id, { mfa: current.mfa, metadata: current.metadata });
      response.appendHeader("Set-Cookie", renameCookie(saved.cookie, name));
    }
    return { user: { id: user.id, email: user.email, displayName: user.displayName } };
  }

  @Post("switch-account")
  @HttpCode(200)
  async switchAccount(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
    @Req() request: SessionRequest,
    @Res({ passthrough: true }) response: CookieResponse,
  ): Promise<{ user: AuthUser }> {
    const record = body && typeof body === "object" && !Array.isArray(body)
      ? body as Record<string, unknown>
      : {};
    const requestedId = record.userId;
    const rememberCurrentAccount = record.rememberCurrentAccount === undefined ? true : record.rememberCurrentAccount;
    if (typeof requestedId !== "string" || !userIdPattern.test(requestedId)) {
      throw new BadRequestException("Choose a valid saved account.");
    }
    if (typeof rememberCurrentAccount !== "boolean") {
      throw new BadRequestException("Choose whether to keep this account available for quick switching.");
    }
    if (requestedId === user.id) return { user };

    const current = await this.currentSession(user, request);
    const savedName = accountCookieName(requestedId);
    const saved = await this.sessions.validate(readCookie(request.headers.cookie, savedName));
    if (!saved || saved.userId !== requestedId) throw new UnauthorizedException("That saved account has expired. Sign in again to add it back.");

    const targetUser = await this.users.findActiveById(requestedId);
    if (!targetUser) throw new UnauthorizedException("That account is no longer active.");
    if (await this.mfaPolicy.requiresEnrollment(targetUser)) {
      throw new UnauthorizedException("That account needs to complete authenticator setup. Sign in again to continue.");
    }

    const currentSavedName = accountCookieName(user.id);
    const currentSaved = await this.sessions.validate(readCookie(request.headers.cookie, currentSavedName));
    if (currentSaved?.userId === user.id) await this.sessions.revoke(currentSaved.id, { userId: user.id });
    const preserveCurrent = rememberCurrentAccount
      ? await this.sessions.create(user.id, { mfa: current.mfa, metadata: current.metadata })
      : null;
    const targetActive = await this.sessions.create(requestedId, { mfa: saved.mfa, metadata: saved.metadata });
    await this.sessions.revoke(current.id, { userId: user.id });
    await this.auth.markSignedIn(requestedId);
    if (preserveCurrent) response.appendHeader("Set-Cookie", renameCookie(preserveCurrent.cookie, currentSavedName));
    else response.appendHeader("Set-Cookie", renameCookie(this.sessions.clearCookie(), currentSavedName));
    response.appendHeader("Set-Cookie", targetActive.cookie);
    return { user: targetUser };
  }

  @Post("forget-account")
  @HttpCode(200)
  async forgetSavedAccount(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
    @Req() request: SessionRequest,
    @Res({ passthrough: true }) response: CookieResponse,
  ): Promise<{ success: true }> {
    const requestedId = body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>).userId
      : null;
    if (typeof requestedId !== "string" || !userIdPattern.test(requestedId)) {
      throw new BadRequestException("Choose a valid saved account.");
    }
    const name = accountCookieName(requestedId);
    const token = readCookie(request.headers.cookie, name);
    const saved = await this.sessions.validate(token);
    if (saved?.userId === requestedId) await this.sessions.revoke(saved.id, { userId: requestedId });
    const clear = this.sessions.clearCookie();
    response.appendHeader("Set-Cookie", renameCookie(clear, name));
    return { success: true };
  }

  @Public()
  @Patch("change-password")
  @HttpCode(200)
  @Throttle({
    default: { limit: 30, ttl: minutes(15) },
    account: { limit: 5, ttl: minutes(15), getTracker: accountEmailAndIp },
  })
  async changePassword(@Body() body: unknown): Promise<AuthEntryResponse> {
    const input = parseChangePassword(body);
    const updatedUser = await this.auth.changePassword(input.email, input.currentPassword, input.newPassword);
    return this.completeSignIn(updatedUser);
  }

  @Public()
  @Post("sign-out")
  @HttpCode(204)
  async signOut(): Promise<void> {
    await this.signIn.signOut();
  }

  private async completeSignIn(user: AuthUser): Promise<AuthEntryResponse> {
    const issued = await this.signIn.signIn(user.id, { method: "password" });
    await this.auth.markSignedIn(user.id);
    if (issued.session.mfa === "pending") return { mfaRequired: true };
    if (user.mustChangePassword) return { user };
    if (await this.mfaPolicy.requiresEnrollment(user)) return { user, mfaSetupRequired: true };
    return { user };
  }

  private async currentSession(user: AuthUser, request: SessionRequest): Promise<SessionRecord> {
    const session = await this.sessions.validate(this.sessions.tokenFrom(request));
    if (!session || session.userId !== user.id || session.mfa === "pending") {
      throw new UnauthorizedException("Sign in again to manage saved accounts.");
    }
    return session;
  }
}

function accountCookieName(userId: string): string {
  return `helpdesk_account_${userId.toLowerCase()}`;
}

function readCookie(cookieHeader: string | string[] | undefined, name: string): string | undefined {
  const header = Array.isArray(cookieHeader) ? cookieHeader.join("; ") : cookieHeader;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    return part.slice(separator + 1).trim();
  }
  return undefined;
}

function renameCookie(cookie: string, name: string): string {
  return cookie.replace(/^[^=]+=/, `${name}=`);
}

function parseChangePassword(body: unknown): { email: string; currentPassword: string; newPassword: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequestException("Enter your current password and a new password.");
  }
  const record = body as Record<string, unknown>;
  const email = typeof record.email === "string" ? record.email.trim().normalize("NFC").toLowerCase() : "";
  const currentPassword = typeof record.currentPassword === "string" ? record.currentPassword : "";
  const newPassword = typeof record.newPassword === "string" ? record.newPassword : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException("Enter the email address for this account.");
  }
  if (!currentPassword || Buffer.byteLength(currentPassword, "utf8") > 4096) {
    throw new BadRequestException("Enter your current password.");
  }
  assertStrongPassword(newPassword, "new password");
  return { email, currentPassword, newPassword };
}

function parseNewPassword(body: unknown): string {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequestException("Enter a password.");
  }
  const password = (body as Record<string, unknown>).password;
  if (typeof password !== "string") throw new BadRequestException("Enter a password.");
  assertStrongPassword(password);
  return password;
}

@Public()
@Controller("setup")
export class SetupController {
  constructor(private readonly auth: AuthService, private readonly signIn: SignInService) {}

  @Get("status")
  async getStatus(): Promise<{ required: boolean; available: boolean }> {
    return this.auth.setupStatus();
  }

  @Post("bootstrap")
  @HttpCode(200)
  @Throttle({
    default: { limit: 10, ttl: minutes(60) },
    account: { limit: 3, ttl: minutes(15), getTracker: accountEmail },
  })
  async createFirstAdmin(@Body() body: unknown): Promise<{ user: AuthUser }> {
    const input = validateBootstrapInput(body);
    const user = await this.auth.bootstrap(input, input.setupToken);
    await this.signIn.signIn(user.id, { method: "password" });
    await this.auth.markSignedIn(user.id);
    return { user };
  }
}
