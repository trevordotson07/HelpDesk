import { BadRequestException, ConflictException, ForbiddenException, Injectable, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { PasswordHasher } from "@nestjs/authentication";
import { timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service.js";
import { parseAccountAccessPolicy } from "../settings/settings.validation.js";
import type { AccountAccessPolicy } from "../settings/settings.types.js";
import type { AuthUser, ThemePreference } from "./auth.types.js";
import { SYSTEM_ROLE_PERMISSIONS } from "./permissions.js";
import { assertStrongPassword } from "./password-policy.js";
import { UserRepository } from "./user.repository.js";

export interface BootstrapInput {
  organizationName: string;
  email: string;
  displayName: string;
  password: string;
}

export interface SignupInput {
  email: string;
  displayName: string;
  password: string;
}

export interface ProfileInput {
  displayName: string;
  avatarDataUrl: string | null;
}

export function validateProfileInput(body: unknown): ProfileInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new BadRequestException("Enter your profile details.");
  const record = body as Record<string, unknown>;
  const displayName = typeof record.displayName === "string" ? record.displayName.trim() : "";
  if (!displayName || displayName.length > 100) throw new BadRequestException("Your name is required and must be 100 characters or fewer.");
  const avatarDataUrl = record.avatarDataUrl;
  if (avatarDataUrl !== null && typeof avatarDataUrl !== "string") throw new BadRequestException("Choose a valid profile image.");
  if (typeof avatarDataUrl === "string" && !isValidAvatarDataUrl(avatarDataUrl)) {
    throw new BadRequestException("Choose a PNG, JPEG, or WebP image no larger than 512 KiB.");
  }
  return { displayName, avatarDataUrl: avatarDataUrl as string | null };
}

function isValidAvatarDataUrl(value: string): boolean {
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || value.length > 700_000) return false;
  const bytes = Buffer.from(match[2]!, "base64");
  if (bytes.length === 0 || bytes.length > 512 * 1024 || bytes.toString("base64") !== match[2]) return false;
  if (match[1] === "png") return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (match[1] === "jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
}

@Injectable()
export class AuthService {
  constructor(
    private readonly database: DatabaseService,
    private readonly users: UserRepository,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  async verifyCredentials(email: string, password: string): Promise<AuthUser | null> {
    const found = await this.users.findCredentials(email);
    const passwordValid = await this.passwordHasher.verify(password, found?.passwordHash);
    return passwordValid && found?.user ? found.user : null;
  }

  async markSignedIn(userId: string): Promise<void> {
    await this.users.markSignedIn(userId);
  }

  async updateThemePreference(userId: string, preference: ThemePreference): Promise<void> {
    await this.users.updateThemePreference(userId, preference);
  }

  async updateProfile(userId: string, value: ProfileInput): Promise<AuthUser> {
    const user = await this.users.updateProfile(userId, value.displayName, value.avatarDataUrl);
    if (!user) throw new UnauthorizedException("This account is no longer active.");
    return user;
  }

  async changePassword(email: string, currentPassword: string, newPassword: string): Promise<AuthUser> {
    assertStrongPassword(newPassword, "new password");
    if (currentPassword === newPassword) {
      throw new BadRequestException("Choose a new password that differs from the current password.");
    }

    const found = await this.users.findCredentials(email);
    const passwordValid = await this.passwordHasher.verify(currentPassword, found?.passwordHash);
    if (!passwordValid || !found?.user) {
      throw new UnauthorizedException("The current password is incorrect.");
    }
    await this.users.updatePasswordAndInvalidateSessions(found.user.id, await this.passwordHasher.hash(newPassword));
    const user = await this.users.findActiveById(found.user.id);
    if (!user) throw new UnauthorizedException("This account is no longer active.");
    return user;
  }

  async setPassword(userId: string, password: string): Promise<AuthUser> {
    assertStrongPassword(password, "password");
    const changed = await this.users.setPasswordIfMissingAndInvalidateSessions(userId, await this.passwordHasher.hash(password));
    if (!changed) throw new ConflictException("This account already has a password, or is no longer active.");
    const user = await this.users.findActiveById(userId);
    if (!user) throw new UnauthorizedException("This account is no longer active.");
    return user;
  }

  async setupStatus(): Promise<{ required: boolean; available: boolean }> {
    const result = await this.database.query<{ setup_completed: boolean }>(
      "SELECT setup_completed FROM organizations WHERE id = 1",
    );
    const required = result.rows[0]?.setup_completed === false;
    return { required, available: required && this.isSetupTokenConfigured() };
  }

  async publicSignupPolicy(): Promise<{ enabled: boolean; allowedEmailDomains: string[] }> {
    const result = await this.database.query<{ setup_completed: boolean; account_access: unknown }>(`
      SELECT setup_completed, settings->'accountAccess' AS account_access
      FROM organizations
      WHERE id = 1
    `);
    const organization = result.rows[0];
    const policy = parseAccountAccessPolicy(organization?.account_access);
    const enabled = organization?.setup_completed === true && policy.signupMode === "email_domain_allowlist";
    return { enabled, allowedEmailDomains: enabled ? policy.allowedEmailDomains : [] };
  }

  async signup(input: SignupInput): Promise<AuthUser> {
    assertStrongPassword(input.password);
    const policyResult = await this.database.query<{ setup_completed: boolean; account_access: unknown }>(`
      SELECT setup_completed, settings->'accountAccess' AS account_access
      FROM organizations
      WHERE id = 1
    `);
    const initialOrganization = policyResult.rows[0];
    if (initialOrganization?.setup_completed !== true) {
      throw new ForbiddenException("Account registration is not available yet.");
    }
    assertSignupAllowed(parseAccountAccessPolicy(initialOrganization.account_access), input.email);
    const passwordHash = await this.passwordHasher.hash(input.password);

    let userId: string;
    try {
      userId = await this.database.transaction(async (client) => {
        const organizationResult = await client.query<{ setup_completed: boolean; account_access: unknown }>(`
          SELECT setup_completed, settings->'accountAccess' AS account_access
          FROM organizations
          WHERE id = 1
          FOR UPDATE
        `);
        const organization = organizationResult.rows[0];
        if (organization?.setup_completed !== true) {
          throw new ForbiddenException("Account registration is not available yet.");
        }
        assertSignupAllowed(parseAccountAccessPolicy(organization.account_access), input.email);

        const created = await client.query<{ id: string }>(`
          INSERT INTO users (email, display_name, password_hash, is_active, must_change_password, email_verified)
          VALUES ($1, $2, $3, true, false, false)
          RETURNING id
        `, [input.email, input.displayName, passwordHash]);
        const id = created.rows[0]?.id;
        if (!id) throw new ServiceUnavailableException("The requester account could not be created.");

        const role = await client.query(`
          INSERT INTO user_roles (user_id, role_id)
          SELECT $1, id FROM roles WHERE key = 'requester'
        `, [id]);
        if (role.rowCount !== 1) throw new ServiceUnavailableException("The default requester role is missing from the database.");
        return id;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException("An account with this email address already exists.");
      throw error;
    }

    const user = await this.users.findActiveById(userId);
    if (!user) throw new ServiceUnavailableException("The requester account could not be loaded after registration.");
    return user;
  }

  async bootstrap(input: BootstrapInput, providedToken: string): Promise<AuthUser> {
    assertStrongPassword(input.password);
    this.assertSetupToken(providedToken);
    const passwordHash = await this.passwordHasher.hash(input.password);

    return this.database.transaction(async (client) => {
      const organization = await client.query<{ setup_completed: boolean }>(
        "SELECT setup_completed FROM organizations WHERE id = 1 FOR UPDATE",
      );
      if (organization.rows[0]?.setup_completed !== false) {
        throw new ConflictException("Initial setup has already been completed.");
      }

      const existingUser = await client.query("SELECT 1 FROM users LIMIT 1");
      if (existingUser.rowCount) {
        throw new ConflictException("An account already exists. Initial setup is disabled.");
      }

      const created = await client.query<{ id: string; email: string; display_name: string }>(`
        INSERT INTO users (email, display_name, password_hash, is_active, email_verified)
        VALUES ($1, $2, $3, true, true)
        RETURNING id, email, display_name
      `, [input.email, input.displayName, passwordHash]);
      const user = created.rows[0];
      if (!user) throw new ServiceUnavailableException("The administrator account could not be created.");

      await this.assignInitialRoleAndTeam(client, user.id);
      await client.query(
        "UPDATE organizations SET name = $1, setup_completed = true, updated_at = now() WHERE id = 1",
        [input.organizationName],
      );

      return {
        id: user.id,
        email: user.email,
        displayName: user.display_name,
        roles: ["admin"],
        permissions: [...SYSTEM_ROLE_PERMISSIONS.admin],
        teamIds: await this.getDefaultTeamIds(client),
        themePreference: "organization",
      };
    });
  }

  private assertSetupToken(providedToken: string): void {
    const expectedToken = process.env.SETUP_TOKEN;
    if (!this.isSetupTokenConfigured() || !expectedToken) {
      throw new ServiceUnavailableException("Initial setup requires a random SETUP_TOKEN of at least 32 bytes.");
    }

    const expected = Buffer.from(expectedToken, "utf8");
    const provided = Buffer.from(providedToken, "utf8");
    if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
      throw new UnauthorizedException("The setup token is invalid.");
    }
  }

  private isSetupTokenConfigured(): boolean {
    return Buffer.byteLength(process.env.SETUP_TOKEN ?? "", "utf8") >= 32;
  }

  private async assignInitialRoleAndTeam(client: PoolClient, userId: string): Promise<void> {
    const role = await client.query("INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = 'admin'", [userId]);
    const team = await client.query("INSERT INTO team_memberships (user_id, team_id) SELECT $1, id FROM teams WHERE is_default = true", [userId]);
    if (role.rowCount !== 1 || team.rowCount !== 1) {
      throw new ServiceUnavailableException("The default admin role or team is missing from the database.");
    }
  }

  private async getDefaultTeamIds(client: PoolClient): Promise<string[]> {
    const result = await client.query<{ id: string }>("SELECT id FROM teams WHERE is_default = true");
    return result.rows.map((row) => row.id);
  }
}

export function validateBootstrapInput(body: unknown): BootstrapInput & { setupToken: string } {
  if (!body || typeof body !== "object") throw new BadRequestException("A setup form is required.");
  const record = body as Record<string, unknown>;
  const organizationName = typeof record.organizationName === "string" ? record.organizationName.trim() : "";
  const email = typeof record.email === "string" ? record.email.trim().normalize("NFC").toLowerCase() : "";
  const displayName = typeof record.displayName === "string" ? record.displayName.trim() : "";
  const password = typeof record.password === "string" ? record.password : "";
  const setupToken = typeof record.setupToken === "string" ? record.setupToken : "";

  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException("Enter a valid email address.");
  }
  if (!organizationName || organizationName.length > 120) {
    throw new BadRequestException("Organization name is required and must be 120 characters or fewer.");
  }
  if (!displayName || displayName.length > 100) {
    throw new BadRequestException("Name is required and must be 100 characters or fewer.");
  }
  assertStrongPassword(password);
  if (!setupToken || Buffer.byteLength(setupToken, "utf8") > 256) {
    throw new BadRequestException("Enter the setup token supplied by the installer or administrator.");
  }

  return { organizationName, email, displayName, password, setupToken };
}

export function validateSignupInput(body: unknown): SignupInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequestException("Enter your name, work email, and password.");
  }
  const record = body as Record<string, unknown>;
  const email = typeof record.email === "string" ? record.email.trim().normalize("NFC").toLowerCase() : "";
  const displayName = typeof record.displayName === "string" ? record.displayName.trim() : "";
  const password = typeof record.password === "string" ? record.password : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException("Enter a valid email address.");
  }
  if (!displayName || displayName.length > 100) {
    throw new BadRequestException("Name is required and must be 100 characters or fewer.");
  }
  assertStrongPassword(password);
  return { email, displayName, password };
}

function assertSignupAllowed(policy: AccountAccessPolicy, email: string): void {
  if (policy.signupMode !== "email_domain_allowlist") {
    throw new ForbiddenException("Public account registration is not enabled for this organization.");
  }
  const domain = email.slice(email.lastIndexOf("@") + 1).toLowerCase();
  if (!policy.allowedEmailDomains.includes(domain)) {
    throw new ForbiddenException("Sign-up is limited to approved organization email domains.");
  }
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "23505");
}
