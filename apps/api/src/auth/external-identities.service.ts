import { BadRequestException, ConflictException, ForbiddenException, Injectable } from "@nestjs/common";
import {
  AuthenticationRegistry,
  OidcAccountResolver,
  type OAuthTokens,
  type OidcProfile,
  type OidcResolveContext,
} from "@nestjs/authentication";
import { DatabaseService } from "../database/database.service.js";
import { parseAccountAccessPolicy } from "../settings/settings.validation.js";
import { configuredOidcProviders } from "./oidc-config.js";
import { UserRepository } from "./user.repository.js";

export type ExternalProvider = "google" | "microsoft" | "apple";

interface IdentityRow {
  provider: ExternalProvider;
}

function asProvider(value: string): ExternalProvider | null {
  return value === "google" || value === "microsoft" || value === "apple" ? value : null;
}

function hasVerifiedEmail(profile: OidcProfile, provider: ExternalProvider): boolean {
  if (profile.emailVerified) return true;
  if (provider !== "apple") return false;
  // Apple encodes this OIDC claim as the string "true" in its signed ID token.
  return profile.claims.email_verified === true || profile.claims.email_verified === "true";
}

function normalizeEmail(value: string): string | null {
  const email = value.trim().normalize("NFC").toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

@Injectable()
export class ExternalIdentitiesService extends OidcAccountResolver {
  constructor(
    private readonly database: DatabaseService,
    private readonly users: UserRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerHandler("oidc", this);
  }

  async resolveUser(profile: OidcProfile, _tokens: OAuthTokens, context: OidcResolveContext): Promise<{ id: string } | null> {
    const provider = asProvider(profile.provider);
    const issuer = typeof profile.claims.iss === "string" ? profile.claims.iss : "";
    if (!provider || !issuer || !profile.subject || profile.subject.length > 512) return null;

    if (context.linkTo) return this.linkIdentity(context.linkTo.id, provider, issuer, profile);

    const existing = await this.database.query<{ user_id: string }>(`
      SELECT user_id FROM user_external_identities
      WHERE provider = $1 AND issuer = $2 AND subject = $3
    `, [provider, issuer, profile.subject]);
    if (existing.rows[0]) {
      const user = await this.users.findActiveById(existing.rows[0].user_id);
      return user && !user.mustChangePassword ? { id: user.id } : null;
    }

    return this.createRequesterAccount(provider, issuer, profile);
  }

  async listMethods(userId: string): Promise<{ passwordEnabled: boolean; linkedProviders: ExternalProvider[]; availableProviders: string[] }> {
    const [password, identities] = await Promise.all([
      this.database.query<{ password_enabled: boolean }>(`
        SELECT password_hash IS NOT NULL AS password_enabled FROM users WHERE id = $1 AND is_active = true
      `, [userId]),
      this.database.query<IdentityRow>(`
        SELECT provider FROM user_external_identities WHERE user_id = $1 ORDER BY provider
      `, [userId]),
    ]);
    if (!password.rows[0]) throw new ForbiddenException("This account is no longer active.");
    return {
      passwordEnabled: password.rows[0].password_enabled,
      linkedProviders: identities.rows.map((row) => row.provider),
      availableProviders: configuredOidcProviders(),
    };
  }

  async removeProvider(userId: string, name: string): Promise<void> {
    const provider = asProvider(name);
    if (!provider) throw new BadRequestException("Choose Google, Microsoft, or Apple.");
    await this.database.transaction(async (client) => {
      const account = await client.query<{ password_enabled: boolean }>(`
        SELECT password_hash IS NOT NULL AS password_enabled FROM users
        WHERE id = $1 AND is_active = true FOR UPDATE
      `, [userId]);
      if (!account.rows[0]) throw new ForbiddenException("This account is no longer active.");
      const otherMethods = await client.query(`
        SELECT 1 FROM user_external_identities WHERE user_id = $1 AND provider <> $2 LIMIT 1
      `, [userId, provider]);
      if (!account.rows[0].password_enabled && otherMethods.rowCount === 0) {
        throw new ConflictException("Add a password or connect another sign-in method before disconnecting this one.");
      }
      await client.query("DELETE FROM user_external_identities WHERE user_id = $1 AND provider = $2", [userId, provider]);
    });
  }

  private async linkIdentity(userId: string, provider: ExternalProvider, issuer: string, profile: OidcProfile): Promise<{ id: string } | null> {
    return this.database.transaction(async (client) => {
      const account = await client.query<{ id: string }>("SELECT id FROM users WHERE id = $1 AND is_active = true FOR UPDATE", [userId]);
      if (!account.rows[0]) return null;

      const identity = await client.query<{ user_id: string }>(`
        SELECT user_id FROM user_external_identities WHERE provider = $1 AND issuer = $2 AND subject = $3
      `, [provider, issuer, profile.subject]);
      if (identity.rows[0]) return identity.rows[0].user_id === userId ? { id: userId } : null;

      const existingProvider = await client.query(`
        SELECT 1 FROM user_external_identities WHERE user_id = $1 AND provider = $2 LIMIT 1
      `, [userId, provider]);
      if (existingProvider.rowCount) return null;

      const inserted = await client.query(`
        INSERT INTO user_external_identities (user_id, provider, issuer, subject)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT DO NOTHING
        RETURNING user_id
      `, [userId, provider, issuer, profile.subject]);
      return inserted.rowCount === 1 ? { id: userId } : null;
    });
  }

  private async createRequesterAccount(provider: ExternalProvider, issuer: string, profile: OidcProfile): Promise<{ id: string } | null> {
    const email = profile.email ? normalizeEmail(profile.email) : null;
    if (!email || !hasVerifiedEmail(profile, provider)) return null;
    const organization = await this.database.query<{ setup_completed: boolean; account_access: unknown }>(`
      SELECT setup_completed, settings->'accountAccess' AS account_access FROM organizations WHERE id = 1
    `);
    const organizationRow = organization.rows[0];
    const policy = parseAccountAccessPolicy(organizationRow?.account_access);
    if (organizationRow?.setup_completed !== true || policy.signupMode !== "email_domain_allowlist") return null;
    const domain = email.slice(email.lastIndexOf("@") + 1);
    if (!policy.allowedEmailDomains.includes(domain)) return null;

    try {
      return await this.database.transaction(async (client) => {
        const locked = await client.query<{ setup_completed: boolean; account_access: unknown }>(`
          SELECT setup_completed, settings->'accountAccess' AS account_access
          FROM organizations WHERE id = 1 FOR UPDATE
        `);
        const current = locked.rows[0];
        const currentPolicy = parseAccountAccessPolicy(current?.account_access);
        if (current?.setup_completed !== true || currentPolicy.signupMode !== "email_domain_allowlist"
          || !currentPolicy.allowedEmailDomains.includes(domain)) return null;

        const existing = await client.query("SELECT 1 FROM users WHERE lower(email) = lower($1) LIMIT 1", [email]);
        if (existing.rowCount) return null;

        const created = await client.query<{ id: string }>(`
          INSERT INTO users (email, display_name, password_hash, is_active, must_change_password, email_verified)
          VALUES ($1, $2, NULL, true, false, true)
          RETURNING id
        `, [email, profile.name?.trim().slice(0, 100) || email.slice(0, email.indexOf("@"))]);
        const userId = created.rows[0]?.id;
        if (!userId) return null;

        const role = await client.query(`
          INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = 'requester'
        `, [userId]);
        if (role.rowCount !== 1) throw new Error("The default requester role is missing.");
        await client.query(`
          INSERT INTO user_external_identities (user_id, provider, issuer, subject) VALUES ($1, $2, $3, $4)
        `, [userId, provider, issuer, profile.subject]);
        return { id: userId };
      });
    } catch (error) {
      if (isUniqueViolation(error)) return null;
      throw error;
    }
  }
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "23505");
}
