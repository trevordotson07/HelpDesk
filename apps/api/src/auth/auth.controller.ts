import { BadRequestException, Body, Controller, Get, HttpCode, Patch, Post, UnauthorizedException } from "@nestjs/common";
import {
  CurrentUser,
  Public,
  SignInService,
} from "@nestjs/authentication";
import { Throttle, minutes } from "@nestjs/throttler";
import type { AuthUser, ThemePreference } from "./auth.types.js";
import { accountEmail, accountEmailAndIp } from "./account-email.js";
import { AuthService, validateBootstrapInput, validateSignupInput } from "./auth.service.js";
import { AccountInvitationsService, parseAcceptInvitation } from "./account-invitations.service.js";
import { PasswordResetService, parseCompletePasswordReset, parseRequestPasswordReset } from "./password-reset.service.js";
import { MfaPolicyService } from "./mfa-policy.service.js";

export interface AuthEntryResponse {
  user?: AuthUser;
  mfaRequired?: true;
  mfaSetupRequired?: true;
}

interface SignInBody {
  email: string;
  password: string;
}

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
  if (preference !== "organization" && preference !== "light" && preference !== "dark") {
    throw new BadRequestException("Choose the organization default, light, or dark theme.");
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
  if (newPassword.length < 12 || Buffer.byteLength(newPassword, "utf8") > 4096) {
    throw new BadRequestException("Use a new password with at least 12 characters and at most 4 KiB.");
  }
  return { email, currentPassword, newPassword };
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
