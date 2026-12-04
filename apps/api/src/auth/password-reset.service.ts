import { createHash, randomBytes } from "node:crypto";
import { BadRequestException, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { PasswordHasher } from "@nestjs/authentication";
import type { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service.js";
import { OrganizationSettingsService } from "../settings/organization-settings.service.js";
import { MailerService } from "../tickets/mailer.service.js";

const PASSWORD_RESET_TTL_MINUTES = 60;
const GENERIC_RESET_RESPONSE = "If an active account with that email exists and email delivery is configured, a reset link will be sent.";

export interface RequestPasswordResetInput {
  email: string;
}

export interface CompletePasswordResetInput {
  token: string;
  password: string;
}

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly passwordHasher: PasswordHasher,
    private readonly mailer: MailerService,
    private readonly settings: OrganizationSettingsService,
  ) {}

  async request(email: string): Promise<{ message: string }> {
    if (!this.mailer.isConfigured) return { message: GENERIC_RESET_RESPONSE };

    try {
      const userResult = await this.database.query<{ id: string; email: string; display_name: string }>(`
        SELECT id, email, display_name
        FROM users
        WHERE lower(email) = lower($1) AND is_active = true
      `, [email]);
      const user = userResult.rows[0];
      if (!user) return { message: GENERIC_RESET_RESPONSE };

      const [settings, organizationResult] = await Promise.all([
        this.settings.get(),
        this.database.query<{ name: string }>("SELECT name FROM organizations WHERE id = 1"),
      ]);
      const organizationName = (organizationResult.rows[0]?.name ?? "HelpDesk").replace(/[\r\n]+/g, " ").trim().slice(0, 120) || "HelpDesk";
      const token = randomBytes(32).toString("base64url");
      const tokenHash = hashToken(token);
      await this.database.transaction(async (client) => {
        await client.query(`
          UPDATE password_reset_tokens SET invalidated_at = now()
          WHERE user_id = $1 AND used_at IS NULL AND invalidated_at IS NULL
        `, [user.id]);
        await client.query(`
          INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
          VALUES ($1, $2, now() + make_interval(mins => $3))
        `, [user.id, tokenHash, PASSWORD_RESET_TTL_MINUTES]);
      });

      const url = new URL("/", settings.appBaseUrl);
      url.searchParams.set("passwordReset", token);
      try {
        await this.mailer.send({
          to: user.email,
          subject: `Reset your ${organizationName} HelpDesk password`,
          text: [
            `Hello ${user.display_name},`,
            "",
            `Use this link to choose a new password for your ${organizationName} HelpDesk account.`,
            `The link expires in ${PASSWORD_RESET_TTL_MINUTES} minutes and can be used once.`,
            "",
            url.toString(),
            "",
            "If you did not request a password reset, you can ignore this message.",
          ].join("\n"),
        });
      } catch {
        await this.invalidateToken(tokenHash).catch(() => undefined);
        this.logger.warn("Could not deliver a password reset email.");
      }
    } catch {
      // Keep response behavior the same for unknown accounts, SMTP failures, and server-side errors.
      this.logger.warn("Could not prepare a password reset request.");
    }

    return { message: GENERIC_RESET_RESPONSE };
  }

  async complete(input: CompletePasswordResetInput): Promise<void> {
    const tokenHash = hashToken(input.token);
    const available = await this.database.query<{ id: string }>(`
      SELECT reset_token.id
      FROM password_reset_tokens reset_token
      JOIN users account ON account.id = reset_token.user_id
      WHERE reset_token.token_hash = $1
        AND reset_token.used_at IS NULL
        AND reset_token.invalidated_at IS NULL
        AND reset_token.expires_at > now()
        AND account.is_active = true
    `, [tokenHash]);
    if (!available.rowCount) throw invalidResetToken();

    const passwordHash = await this.passwordHasher.hash(input.password);
    await this.database.transaction(async (client) => {
      const tokenResult = await client.query<{ id: string; user_id: string }>(`
        SELECT reset_token.id, reset_token.user_id
        FROM password_reset_tokens reset_token
        JOIN users account ON account.id = reset_token.user_id
        WHERE reset_token.token_hash = $1
          AND reset_token.used_at IS NULL
          AND reset_token.invalidated_at IS NULL
          AND reset_token.expires_at > now()
          AND account.is_active = true
        FOR UPDATE OF reset_token, account
      `, [tokenHash]);
      const token = tokenResult.rows[0];
      if (!token) throw invalidResetToken();

      const updated = await client.query(`
        UPDATE users
        SET password_hash = $2, must_change_password = false, email_verified = true, updated_at = now()
        WHERE id = $1 AND is_active = true
      `, [token.user_id, passwordHash]);
      if (updated.rowCount !== 1) throw invalidResetToken();
      await client.query("DELETE FROM user_sessions WHERE user_id = $1", [token.user_id]);
      const used = await client.query(`
        UPDATE password_reset_tokens SET used_at = now()
        WHERE id = $1 AND used_at IS NULL AND invalidated_at IS NULL AND expires_at > now()
      `, [token.id]);
      if (used.rowCount !== 1) throw invalidResetToken();
    });
  }

  private async invalidateToken(tokenHash: string): Promise<void> {
    await this.database.query(`
      UPDATE password_reset_tokens SET invalidated_at = now()
      WHERE token_hash = $1 AND used_at IS NULL AND invalidated_at IS NULL
    `, [tokenHash]);
  }
}

export function parseRequestPasswordReset(value: unknown): RequestPasswordResetInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException("Enter the work email for your account.");
  }
  const rawEmail = (value as Record<string, unknown>).email;
  const email = typeof rawEmail === "string" ? rawEmail.trim().normalize("NFC").toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException("Enter a valid work email address.");
  }
  return { email };
}

export function parseCompletePasswordReset(value: unknown): CompletePasswordResetInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException("Open the password reset link and choose a new password.");
  }
  const record = value as Record<string, unknown>;
  const token = typeof record.token === "string" ? record.token : "";
  const password = typeof record.password === "string" ? record.password : "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw invalidResetToken();
  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 4096) {
    throw new BadRequestException("Use a password with at least 12 characters and at most 4 KiB.");
  }
  return { token, password };
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function invalidResetToken(): UnauthorizedException {
  return new UnauthorizedException("This password reset link is invalid, expired, or has already been used.");
}
