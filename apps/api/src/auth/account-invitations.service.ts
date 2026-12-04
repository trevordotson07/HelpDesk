import { createHash, randomBytes } from "node:crypto";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { PasswordHasher } from "@nestjs/authentication";
import type { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service.js";
import { OrganizationSettingsService } from "../settings/organization-settings.service.js";
import { MailerService } from "../tickets/mailer.service.js";
import type { AuthUser } from "./auth.types.js";
import { hasPermission, requiresElevatedRoleAssignment } from "./permissions.js";
import { UserRepository } from "./user.repository.js";
import type { CreateAccountInput } from "./admin-people.validation.js";
import { AdminPeopleService } from "./admin-people.service.js";

const INVITATION_VALID_DAYS = 7;

export interface AccountInvitation {
  id: string;
  email: string;
  displayName: string;
  roles: string[];
  createdAt: string;
  expiresAt: string;
}

interface InvitationRow {
  id: string;
  email: string;
  display_name: string;
  role_keys: string[];
  created_at: Date | string;
  expires_at: Date | string;
}

export interface AcceptInvitationInput {
  token: string;
  password: string;
}

@Injectable()
export class AccountInvitationsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly passwordHasher: PasswordHasher,
    private readonly users: UserRepository,
    private readonly mailer: MailerService,
    private readonly settings: OrganizationSettingsService,
    private readonly people: AdminPeopleService,
  ) {}

  async list(user: AuthUser): Promise<{ invitations: AccountInvitation[]; smtpConfigured: boolean }> {
    this.requireAccountManager(user);
    const result = await this.database.query<InvitationRow>(`
      SELECT id, email, display_name, role_keys, created_at, expires_at
      FROM account_invitations
      WHERE accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC, lower(email)
    `);
    return { invitations: result.rows.map(toAccountInvitation), smtpConfigured: this.mailer.isConfigured };
  }

  async create(user: AuthUser, input: CreateAccountInput): Promise<AccountInvitation> {
    this.requireAccountManager(user);
    if (!this.mailer.isConfigured) {
      throw new ServiceUnavailableException("Email invitations need SMTP. Configure the mail server or create an account with a temporary password.");
    }

    const settings = await this.settings.get();
    const token = randomBytes(32).toString("base64url");
    const tokenHash = hashToken(token);
    const invitationId = await this.database.transaction(async (client) => {
      await client.query("SELECT id FROM organizations WHERE id = 1 FOR SHARE");
      await this.people.assertAssignableRolesForInvitation(client, user, input.roles);

      const account = await client.query("SELECT id FROM users WHERE lower(email) = lower($1)", [input.email]);
      if (account.rowCount) throw new ConflictException("An account with this email address already exists.");

      const current = await client.query<{ id: string; is_valid: boolean }>(`
        SELECT id, expires_at > now() AS is_valid
        FROM account_invitations
        WHERE lower(email) = lower($1) AND accepted_at IS NULL AND revoked_at IS NULL
        FOR UPDATE
      `, [input.email]);
      const existing = current.rows[0];
      if (existing?.is_valid) throw new ConflictException("A pending invitation already exists for this email. Revoke it before sending another.");
      if (existing) {
        await client.query("UPDATE account_invitations SET revoked_at = now() WHERE id = $1", [existing.id]);
      }

      const created = await client.query<{ id: string }>(`
        INSERT INTO account_invitations (email, display_name, role_keys, token_hash, created_by, expires_at)
        VALUES ($1, $2, $3::text[], $4, $5, now() + make_interval(days => $6))
        RETURNING id
      `, [input.email, input.displayName, input.roles, tokenHash, user.id, INVITATION_VALID_DAYS]);
      const id = created.rows[0]?.id;
      if (!id) throw new ServiceUnavailableException("The invitation could not be created.");
      return id;
    }).catch((error: unknown) => {
      if (isUniqueViolation(error)) throw new ConflictException("A pending invitation already exists for this email.");
      throw error;
    });

    const url = new URL("/", settings.appBaseUrl);
    url.searchParams.set("invitation", token);
    const organizationResult = await this.database.query<{ name: string }>("SELECT name FROM organizations WHERE id = 1");
    const organizationName = (organizationResult.rows[0]?.name ?? "HelpDesk").replace(/[\r\n]+/g, " ").trim().slice(0, 120) || "HelpDesk";
    try {
      await this.mailer.send({
        to: input.email,
        subject: `Invitation to join ${organizationName}`,
        text: [
          `Hello ${input.displayName},`,
          "",
          `${user.displayName} invited you to join ${organizationName} on HelpDesk.`,
          `Choose a password to accept the invitation. This link expires in ${INVITATION_VALID_DAYS} days.`,
          "",
          url.toString(),
          "",
          "If you were not expecting this invitation, you can ignore this message.",
        ].join("\n"),
      });
    } catch {
      await this.database.query(`
        UPDATE account_invitations SET revoked_at = now()
        WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL
      `, [invitationId]);
      throw new ServiceUnavailableException("The invitation email could not be sent. Check SMTP settings and try again.");
    }

    const result = await this.database.query<InvitationRow>(`
      SELECT id, email, display_name, role_keys, created_at, expires_at
      FROM account_invitations WHERE id = $1
    `, [invitationId]);
    const row = result.rows[0];
    if (!row) throw new ServiceUnavailableException("The invitation could not be loaded after sending.");
    return toAccountInvitation(row);
  }

  async revoke(user: AuthUser, invitationId: string): Promise<void> {
    this.requireAccountManager(user);
    const result = await this.database.query<{ id: string }>(`
      UPDATE account_invitations SET revoked_at = now()
      WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL
      RETURNING id
    `, [invitationId]);
    if (result.rowCount === 1) return;
    const existing = await this.database.query("SELECT id FROM account_invitations WHERE id = $1", [invitationId]);
    if (!existing.rowCount) throw new NotFoundException("This invitation no longer exists.");
    throw new ConflictException("This invitation has already been accepted or revoked.");
  }

  async accept(input: AcceptInvitationInput): Promise<AuthUser> {
    const tokenHash = hashToken(input.token);
    const available = await this.database.query<{ id: string }>(`
      SELECT id FROM account_invitations
      WHERE token_hash = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
    `, [tokenHash]);
    if (!available.rowCount) throw invalidInvitation();

    const passwordHash = await this.passwordHasher.hash(input.password);
    const userId = await this.database.transaction(async (client) => {
      const invitationResult = await client.query<InvitationRow & { token_hash: string; created_by: string | null }>(`
        SELECT id, email, display_name, role_keys, created_at, expires_at, token_hash, created_by
        FROM account_invitations
        WHERE token_hash = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
        FOR UPDATE
      `, [tokenHash]);
      const invitation = invitationResult.rows[0];
      if (!invitation) throw invalidInvitation();

      const roles = await client.query<{ key: string; permissions: unknown }>(
        "SELECT key, permissions FROM roles WHERE key = ANY($1::text[]) FOR SHARE",
        [invitation.role_keys],
      );
      if (roles.rowCount !== invitation.role_keys.length) {
        throw new ConflictException("One of the invited roles is no longer available. Ask an administrator to send a new invitation.");
      }
      const permissions = roles.rows.flatMap((role) => Array.isArray(role.permissions) ? role.permissions : []);
      if (!permissions.some((permission) => ["tickets.view_own", "tickets.view_team", "tickets.view_all"].includes(String(permission)))) {
        throw new ConflictException("The invited roles no longer grant ticket access. Ask an administrator to send a new invitation.");
      }
      if (requiresElevatedRoleAssignment(permissions)) await this.assertCreatorCanStillAssign(client, invitation.created_by);

      const created = await client.query<{ id: string }>(`
        INSERT INTO users (email, display_name, password_hash, is_active, must_change_password, email_verified)
        VALUES ($1, $2, $3, true, false, true)
        RETURNING id
      `, [invitation.email, invitation.display_name, passwordHash]);
      const id = created.rows[0]?.id;
      if (!id) throw new ServiceUnavailableException("The account could not be created from this invitation.");

      const assigned = await client.query(`
        INSERT INTO user_roles (user_id, role_id)
        SELECT $1, id FROM roles WHERE key = ANY($2::text[])
      `, [id, invitation.role_keys]);
      if (assigned.rowCount !== invitation.role_keys.length) {
        throw new ServiceUnavailableException("One or more invited roles are unavailable.");
      }
      if (permissions.includes("tickets.view_team")) await ensureDefaultTeamMembership(client, id);

      const accepted = await client.query(`
        UPDATE account_invitations
        SET accepted_at = now(), accepted_by_user_id = $2
        WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
      `, [invitation.id, id]);
      if (accepted.rowCount !== 1) throw invalidInvitation();
      return id;
    }).catch((error: unknown) => {
      if (isUniqueViolation(error)) throw new ConflictException("An account with this email address already exists. Ask an administrator to review the invitation.");
      throw error;
    });

    const user = await this.users.findActiveById(userId);
    if (!user) throw new ServiceUnavailableException("The invited account could not be loaded after acceptance.");
    return user;
  }

  private requireAccountManager(user: AuthUser): void {
    if (!hasPermission(user, "admin.people")) throw new ForbiddenException("You do not have permission to manage accounts.");
  }

  private async assertCreatorCanStillAssign(client: PoolClient, creatorId: string | null): Promise<void> {
    if (!creatorId) throw new ConflictException("An administrator must review this invitation before it can be accepted.");
    const result = await client.query<{ allowed: boolean }>(`
      SELECT EXISTS (
        SELECT 1
        FROM users actor
        JOIN user_roles actor_role ON actor_role.user_id = actor.id
        JOIN roles role_record ON role_record.id = actor_role.role_id
        CROSS JOIN LATERAL jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(role_record.permissions) = 'array' THEN role_record.permissions ELSE '[]'::jsonb END
        ) permission(value)
        WHERE actor.id = $1 AND actor.is_active = true AND permission.value = 'admin.roles'
      ) AS allowed
    `, [creatorId]);
    if (result.rows[0]?.allowed !== true) {
      throw new ConflictException("The inviter no longer has permission to assign one of these roles. Ask an administrator to send a new invitation.");
    }
  }
}

export function parseAcceptInvitation(value: unknown): AcceptInvitationInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException("Open the invitation link and choose a password.");
  }
  const record = value as Record<string, unknown>;
  const token = typeof record.token === "string" ? record.token : "";
  const password = typeof record.password === "string" ? record.password : "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new UnauthorizedException("This invitation link is invalid or has expired.");
  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 4096) {
    throw new BadRequestException("Use a password with at least 12 characters and at most 4 KiB.");
  }
  return { token, password };
}

function toAccountInvitation(row: InvitationRow): AccountInvitation {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    roles: Array.isArray(row.role_keys) ? row.role_keys : [],
    createdAt: toIso(row.created_at),
    expiresAt: toIso(row.expires_at),
  };
}

function toIso(value: Date | string): string {
  return new Date(typeof value === "string" ? value : value.getTime()).toISOString();
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function invalidInvitation(): UnauthorizedException {
  return new UnauthorizedException("This invitation link is invalid, has expired, or has already been used.");
}

async function ensureDefaultTeamMembership(client: PoolClient, userId: string): Promise<void> {
  const result = await client.query<{ id: string }>("SELECT id FROM teams WHERE is_default = true");
  const teamId = result.rows[0]?.id;
  if (!teamId) throw new ServiceUnavailableException("The shared default team is missing from the database.");
  await client.query("INSERT INTO team_memberships (user_id, team_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [userId, teamId]);
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "23505");
}
