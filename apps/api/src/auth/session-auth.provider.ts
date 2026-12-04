import { Injectable, type ExecutionContext } from "@nestjs/common";
import { AuthenticationRegistry, SessionCookieProvider, type AuthenticationResult, type SessionRecord } from "@nestjs/authentication";
import { UserRepository } from "./user.repository.js";
import type { AuthUser } from "./auth.types.js";
import { MfaPolicyService } from "./mfa-policy.service.js";

@Injectable()
export class SessionAuthProvider extends SessionCookieProvider<AuthUser> {
  constructor(
    private readonly users: UserRepository,
    private readonly mfaPolicy: MfaPolicyService,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  protected validate(session: SessionRecord): Promise<AuthUser | null> {
    return this.users.findActiveById(session.userId).then((user) => user?.mustChangePassword ? null : user);
  }

  override async authenticate(context: ExecutionContext): Promise<AuthenticationResult<AuthUser, SessionRecord> | null> {
    const result = await super.authenticate(context);
    if (!result || result.mfa === "pending" || context.getType() !== "http") return result;
    const request = context.switchToHttp().getRequest<{ method?: string; originalUrl?: string; url?: string }>();
    const path = new URL(request.originalUrl ?? request.url ?? "/", "http://localhost").pathname.replace(/^\/api(?=\/)/, "");
    if (isMfaEnrollmentRoute(request.method, path)) return result;
    if (await this.mfaPolicy.requiresEnrollment(result.user)) return { ...result, mfa: "pending" };
    return result;
  }
}

export function isMfaEnrollmentRoute(method: string | undefined, path: string): boolean {
  return (method === "GET" && path === "/auth/mfa/status")
    || (method === "POST" && (path === "/auth/mfa/enroll" || path === "/auth/mfa/confirm"));
}
