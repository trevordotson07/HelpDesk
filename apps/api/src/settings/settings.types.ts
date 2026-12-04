export interface TicketNotificationRules {
  newTickets: boolean;
  publicReplies: boolean;
  resolved: boolean;
  closed: boolean;
}

export interface AutoCloseSettings {
  resolvedHours: number;
  cancelledHours: number;
}

export interface RetentionSettings {
  ticketInfoDays: number | null;
  attachmentDays: number | null;
  auditLogDays: number | null;
}

export type Weekday = "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday";

export interface DayBusinessHours {
  enabled: boolean;
  opensAt: string;
  closesAt: string;
}

export interface BusinessClosure {
  date: string;
  label: string;
  repeatsAnnually: boolean;
}

export interface BusinessCalendar {
  mode: "business_hours" | "continuous";
  timeZone: string;
  weeklyHours: Record<Weekday, DayBusinessHours>;
  closures: BusinessClosure[];
}

export interface SlaPolicy {
  enabled: boolean;
  pauseWhileWaiting: boolean;
  notifyAtRisk: boolean;
  notifyBreached: boolean;
  responseMinutes: number;
  resolutionMinutes: number;
  warningMinutes: number;
}

export interface SatisfactionPolicy {
  enabled: boolean;
}

export interface AccountAccessPolicy {
  signupMode: "invite_only" | "email_domain_allowlist";
  allowedEmailDomains: string[];
}

export interface MfaPolicy {
  requiredRoles: string[];
}

export interface EmailTemplates {
  newTicketSubject: string;
  newTicketBody: string;
  publicReplySubject: string;
  publicReplyBody: string;
  resolvedSubject: string;
  resolvedBody: string;
  closedSubject: string;
  closedBody: string;
  slaAtRiskSubject: string;
  slaAtRiskBody: string;
  slaBreachedSubject: string;
  slaBreachedBody: string;
}

export interface OrganizationSettings {
  appBaseUrl: string;
  notificationRules: TicketNotificationRules;
  autoClose: AutoCloseSettings;
  retention: RetentionSettings;
  businessCalendar: BusinessCalendar;
  sla: SlaPolicy;
  satisfaction: SatisfactionPolicy;
  accountAccess: AccountAccessPolicy;
  mfa: MfaPolicy;
  emailTemplates: EmailTemplates;
}

export interface AutoCloseEnvironmentPolicy extends AutoCloseSettings {
  checkIntervalSeconds: number;
}
