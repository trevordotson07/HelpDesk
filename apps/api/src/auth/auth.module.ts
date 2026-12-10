import { DirectoryController } from "./directory.controller.js";
import { Module } from "@nestjs/common";
import { AuthenticationModule } from "@nestjs/authentication";
import { AuthController, SetupController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { PostgresSessionStore } from "./postgres-session.store.js";
import { SessionAuthProvider } from "./session-auth.provider.js";
import { UserRepository } from "./user.repository.js";
import { AdminPeopleController } from "./admin-people.controller.js";
import { AdminPeopleService } from "./admin-people.service.js";
import { AdminRolesController } from "./admin-roles.controller.js";
import { AdminRolesService } from "./admin-roles.service.js";
import { AccountInvitationsService } from "./account-invitations.service.js";
import { PasswordResetService } from "./password-reset.service.js";
import { DatabaseModule } from "../database/database.module.js";
import { OrganizationSettingsModule } from "../settings/organization-settings.module.js";
import { MailerModule } from "../tickets/mailer.module.js";
import { PostgresMfaStore } from "./postgres-mfa.store.js";
import { MfaPolicyService } from "./mfa-policy.service.js";
import { MfaController } from "./mfa.controller.js";
import { readMfaEncryptionKey } from "./mfa-config.js";
import { ExternalIdentitiesService } from "./external-identities.service.js";
import { OidcController } from "./oidc.controller.js";
import { oidcOptions } from "./oidc-config.js";
import { PostgresOidcStateStore } from "./postgres-oidc-state.store.js";
import { AppleAuthService } from "./apple-auth.service.js";

const trustedOrigins = (process.env.TRUSTED_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const mfaEncryptionKey = readMfaEncryptionKey();

@Module({
  imports: [
    DatabaseModule,
    OrganizationSettingsModule,
    MailerModule,
    AuthenticationModule.forRoot({
      session: {
        absoluteTtl: "7d",
        idleTtl: "1d",
        trustedOrigins,
        cookie: {
          secure: process.env.SESSION_COOKIE_SECURE !== "false",
          sameSite: "lax",
          path: "/",
        },
        metadata: (request) => ({
          userAgent: request.headers["user-agent"],
          ip: request.ip,
        }),
      },
      ...(mfaEncryptionKey ? {
        mfa: {
          issuer: process.env.MFA_ISSUER?.trim() || "HelpDesk",
          encryption: { keys: [mfaEncryptionKey] },
        },
      } : {}),
      oidc: oidcOptions,
    }),
  ],
  controllers: [DirectoryController, AuthController, MfaController, OidcController, SetupController, AdminPeopleController, AdminRolesController],
  providers: [AuthService, ExternalIdentitiesService, AppleAuthService, AdminPeopleService, AccountInvitationsService, PasswordResetService, AdminRolesService, MfaPolicyService, UserRepository, PostgresSessionStore, PostgresMfaStore, PostgresOidcStateStore, SessionAuthProvider],
})
export class AuthModule {}
