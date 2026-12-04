import { BadRequestException } from "@nestjs/common";
import { DEFAULT_EMAIL_TEMPLATES, EMAIL_TEMPLATE_ALLOWED } from "./email-templates.js";
import type { AccountAccessPolicy, BusinessCalendar, EmailTemplates, MfaPolicy, OrganizationSettings, RetentionSettings, SatisfactionPolicy, SlaPolicy, Weekday } from "./settings.types.js";

export const WEEKDAYS: Weekday[] = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

export const DEFAULT_BUSINESS_CALENDAR: BusinessCalendar = {
  mode: "business_hours",
  timeZone: "UTC",
  weeklyHours: {
    monday: { enabled: true, opensAt: "09:00", closesAt: "17:00" },
    tuesday: { enabled: true, opensAt: "09:00", closesAt: "17:00" },
    wednesday: { enabled: true, opensAt: "09:00", closesAt: "17:00" },
    thursday: { enabled: true, opensAt: "09:00", closesAt: "17:00" },
    friday: { enabled: true, opensAt: "09:00", closesAt: "17:00" },
    saturday: { enabled: false, opensAt: "09:00", closesAt: "17:00" },
    sunday: { enabled: false, opensAt: "09:00", closesAt: "17:00" },
  },
  closures: [],
};

export const DEFAULT_SLA_POLICY: SlaPolicy = {
  enabled: false,
  pauseWhileWaiting: true,
  notifyAtRisk: false,
  notifyBreached: false,
  responseMinutes: 240,
  resolutionMinutes: 2_400,
  warningMinutes: 60,
};

export function parseOrganizationSettings(value: unknown): OrganizationSettings {
  if (!isRecord(value)) throw new BadRequestException("Choose valid organization settings.");
  const notificationRules = value.notificationRules;
  const autoClose = value.autoClose;
  const sla = value.sla;
  if (!isRecord(notificationRules) || !isRecord(autoClose)) {
    throw new BadRequestException("Choose notification rules and auto-close periods.");
  }

  return {
    appBaseUrl: parseAppBaseUrl(value.appBaseUrl),
    notificationRules: {
      newTickets: parseBoolean(notificationRules.newTickets, "New ticket notifications"),
      publicReplies: parseBoolean(notificationRules.publicReplies, "Public reply notifications"),
      resolved: parseBoolean(notificationRules.resolved, "Resolved notifications"),
      closed: parseBoolean(notificationRules.closed, "Closed notifications"),
    },
    autoClose: {
      resolvedHours: parseHours(autoClose.resolvedHours, "Resolved auto-close period"),
      cancelledHours: parseHours(autoClose.cancelledHours, "Cancelled auto-close period"),
    },
    retention: parseRetentionSettings(value.retention),
    businessCalendar: parseBusinessCalendar(value.businessCalendar),
    sla: parseSlaPolicy(sla),
    satisfaction: parseSatisfactionPolicy(value.satisfaction),
    accountAccess: parseAccountAccessPolicy(value.accountAccess),
    mfa: parseMfaPolicy(value.mfa),
    emailTemplates: parseEmailTemplates(value.emailTemplates),
  };
}

export function parseMfaPolicy(value: unknown): MfaPolicy {
  const record = value === undefined ? {} : value;
  if (!isRecord(record)) throw new BadRequestException("Choose a valid authenticator security policy.");
  const rawRoles = record.requiredRoles ?? [];
  if (!Array.isArray(rawRoles) || rawRoles.length > 100) {
    throw new BadRequestException("Choose no more than 100 roles for required authenticator security.");
  }
  const requiredRoles = rawRoles.map((role) => {
    if (typeof role !== "string" || !/^[a-z][a-z0-9_]{1,39}$/.test(role)) {
      throw new BadRequestException("Choose valid organization role keys for authenticator security.");
    }
    return role;
  });
  if (new Set(requiredRoles).size !== requiredRoles.length) {
    throw new BadRequestException("Roles for required authenticator security must be unique.");
  }
  return { requiredRoles };
}

export function parseAccountAccessPolicy(value: unknown): AccountAccessPolicy {
  const record = value === undefined ? {} : value;
  if (!isRecord(record)) throw new BadRequestException("Choose a valid account access policy.");
  const signupMode = record.signupMode ?? "invite_only";
  if (signupMode !== "invite_only" && signupMode !== "email_domain_allowlist") {
    throw new BadRequestException("Choose invite-only access or email-domain self-signup.");
  }
  const rawDomains = record.allowedEmailDomains ?? [];
  if (!Array.isArray(rawDomains) || rawDomains.length > 50) {
    throw new BadRequestException("Add no more than 50 approved email domains.");
  }
  const allowedEmailDomains = rawDomains.map(parseEmailDomain);
  if (new Set(allowedEmailDomains).size !== allowedEmailDomains.length) {
    throw new BadRequestException("Approved email domains must be unique.");
  }
  if (signupMode === "email_domain_allowlist" && allowedEmailDomains.length === 0) {
    throw new BadRequestException("Add at least one approved email domain before enabling self-signup.");
  }
  return { signupMode, allowedEmailDomains };
}

export function parseSatisfactionPolicy(value: unknown): SatisfactionPolicy {
  const record = value === undefined ? {} : value;
  if (!isRecord(record)) throw new BadRequestException("Choose a valid satisfaction feedback policy.");
  const enabled = record.enabled ?? false;
  if (typeof enabled !== "boolean") throw new BadRequestException("Satisfaction feedback must be on or off.");
  return { enabled };
}

export function parseBusinessCalendar(value: unknown): BusinessCalendar {
  const record = value === undefined ? {} : value;
  if (!isRecord(record)) throw new BadRequestException("Choose a valid business schedule.");
  const mode = record.mode ?? DEFAULT_BUSINESS_CALENDAR.mode;
  if (mode !== "business_hours" && mode !== "continuous") throw new BadRequestException("Choose business hours or continuous coverage.");
  const timeZone = record.timeZone ?? DEFAULT_BUSINESS_CALENDAR.timeZone;
  if (typeof timeZone !== "string" || !timeZone.trim() || timeZone.length > 100 || !isValidTimeZone(timeZone)) {
    throw new BadRequestException("Enter a valid time zone such as America/New_York or UTC.");
  }
  const weeklyInput = record.weeklyHours === undefined ? {} : record.weeklyHours;
  if (!isRecord(weeklyInput)) throw new BadRequestException("Choose valid hours for each day.");
  const weeklyHours = {} as BusinessCalendar["weeklyHours"];
  let activeDays = 0;
  for (const weekday of WEEKDAYS) {
    const candidate = weeklyInput[weekday] === undefined ? DEFAULT_BUSINESS_CALENDAR.weeklyHours[weekday] : weeklyInput[weekday];
    if (!isRecord(candidate)) throw new BadRequestException("Choose valid hours for each day.");
    const enabled = candidate.enabled ?? DEFAULT_BUSINESS_CALENDAR.weeklyHours[weekday].enabled;
    const opensAt = candidate.opensAt ?? DEFAULT_BUSINESS_CALENDAR.weeklyHours[weekday].opensAt;
    const closesAt = candidate.closesAt ?? DEFAULT_BUSINESS_CALENDAR.weeklyHours[weekday].closesAt;
    if (typeof enabled !== "boolean" || typeof opensAt !== "string" || typeof closesAt !== "string"
      || !isClockTime(opensAt) || !isClockTime(closesAt) || clockMinutes(opensAt) >= clockMinutes(closesAt)) {
      throw new BadRequestException("Each enabled day needs a valid opening time before its closing time.");
    }
    if (enabled) activeDays += 1;
    weeklyHours[weekday] = { enabled, opensAt, closesAt };
  }
  if (mode === "business_hours" && activeDays === 0) throw new BadRequestException("Enable at least one day when business-hours mode is selected.");

  const rawClosures = record.closures === undefined ? [] : record.closures;
  if (!Array.isArray(rawClosures) || rawClosures.length > 250) throw new BadRequestException("Add no more than 250 holiday or closure dates.");
  const closureKeys = new Set<string>();
  const closures = rawClosures.map((value): BusinessCalendar["closures"][number] => {
    if (!isRecord(value) || typeof value.date !== "string" || !isValidCalendarDate(value.date)
      || typeof value.label !== "string" || !value.label.trim() || value.label.trim().length > 80
      || typeof value.repeatsAnnually !== "boolean") {
      throw new BadRequestException("Each holiday or closure needs a date, a label, and a repeat setting.");
    }
    const key = value.repeatsAnnually ? `annual:${value.date.slice(5)}` : `date:${value.date}`;
    if (closureKeys.has(key)) throw new BadRequestException("Holiday and closure dates must be unique.");
    closureKeys.add(key);
    return { date: value.date, label: value.label.trim(), repeatsAnnually: value.repeatsAnnually };
  }).sort((left, right) => left.date.localeCompare(right.date));

  return { mode, timeZone: timeZone.trim(), weeklyHours, closures };
}

export function parseSlaPolicy(value: unknown): SlaPolicy {
  const record = value === undefined ? {} : value;
  if (!isRecord(record)) throw new BadRequestException("Choose a valid service target policy.");
  const enabled = record.enabled ?? DEFAULT_SLA_POLICY.enabled;
  const pauseWhileWaiting = record.pauseWhileWaiting ?? DEFAULT_SLA_POLICY.pauseWhileWaiting;
  const notifyAtRisk = record.notifyAtRisk ?? DEFAULT_SLA_POLICY.notifyAtRisk;
  const notifyBreached = record.notifyBreached ?? DEFAULT_SLA_POLICY.notifyBreached;
  if (typeof enabled !== "boolean" || typeof pauseWhileWaiting !== "boolean"
    || typeof notifyAtRisk !== "boolean" || typeof notifyBreached !== "boolean") {
    throw new BadRequestException("Service target, waiting-period, and email alert options must be on or off.");
  }
  return {
    enabled,
    pauseWhileWaiting,
    notifyAtRisk,
    notifyBreached,
    responseMinutes: parseTargetMinutes(record.responseMinutes, DEFAULT_SLA_POLICY.responseMinutes, "Response target"),
    resolutionMinutes: parseTargetMinutes(record.resolutionMinutes, DEFAULT_SLA_POLICY.resolutionMinutes, "Resolution target"),
    warningMinutes: parseTargetMinutes(record.warningMinutes, DEFAULT_SLA_POLICY.warningMinutes, "Target warning period"),
  };
}

export function parseRetentionSettings(value: unknown): RetentionSettings {
  const record = value === undefined ? {} : value;
  if (!isRecord(record)) throw new BadRequestException("Choose valid retention periods.");
  return {
    ticketInfoDays: parseRetentionDays(record.ticketInfoDays, "Ticket information retention"),
    attachmentDays: parseRetentionDays(record.attachmentDays, "Attachment retention"),
    auditLogDays: parseRetentionDays(record.auditLogDays, "Admin audit log retention"),
  };
}

export function parseEmailTemplates(value: unknown): EmailTemplates {
  const record = value === undefined ? {} : value;
  if (!isRecord(record)) throw new BadRequestException("Choose valid email templates.");
  const parsed = { ...DEFAULT_EMAIL_TEMPLATES };
  for (const key of Object.keys(DEFAULT_EMAIL_TEMPLATES) as (keyof EmailTemplates)[]) {
    const candidate = record[key] ?? DEFAULT_EMAIL_TEMPLATES[key];
    if (typeof candidate !== "string") throw new BadRequestException("Email templates must be plain text.");
    const subject = key.endsWith("Subject");
    const valueLimit = subject ? 180 : 6_000;
    const normalized = candidate.replace(/\r\n?/g, "\n");
    if (!normalized.trim() || normalized.length > valueLimit || (subject && /[\r\n]/.test(normalized))) {
      throw new BadRequestException(subject
        ? "Email subjects must be one non-empty line of 180 characters or fewer."
        : "Email messages must be non-empty and 6000 characters or fewer.");
    }
    const usedPlaceholders = [...normalized.matchAll(/\{\{\s*([^{}\s]+)\s*\}\}/g)].map((match) => match[1] ?? "");
    if (usedPlaceholders.some((placeholder) => !EMAIL_TEMPLATE_ALLOWED[key].includes(placeholder))) {
      throw new BadRequestException("Use only the listed email template placeholders.");
    }
    if (/\{\{|\}\}/.test(normalized.replace(/\{\{\s*[^{}\s]+\s*\}\}/g, ""))) {
      throw new BadRequestException("Email template placeholders must use the documented {{value}} format.");
    }
    parsed[key] = normalized.trim();
  }
  return parsed;
}

export function parseAppBaseUrl(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.trim().length > 500) {
    throw new BadRequestException("Enter the URL people use to open HelpDesk.");
  }
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new BadRequestException("Enter a complete http:// or https:// application URL.");
  }
  if (!(["http:", "https:"].includes(parsed.protocol)) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new BadRequestException("Use an http:// or https:// URL without credentials, query parameters, or a fragment.");
  }
  return parsed.href.replace(/\/+$/, "") || parsed.origin;
}

function parseBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new BadRequestException(`${label} must be on or off.`);
  return value;
}

function parseEmailDomain(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 253) {
    throw new BadRequestException("Each approved email domain must be a valid domain name.");
  }
  const candidate = value.trim().replace(/^@/, "");
  if (!candidate || /[\\/:@?#*\s]/.test(candidate)) {
    throw new BadRequestException("Enter a domain only, such as example.org. Wildcards and subdomains are not inferred.");
  }
  let domain: string;
  try {
    domain = new URL(`http://${candidate}`).hostname.toLowerCase();
  } catch {
    throw new BadRequestException("Each approved email domain must be a valid domain name.");
  }
  const labels = domain.split(".");
  if (labels.length < 2 || labels.some((label) => !label || label.length > 63
    || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) {
    throw new BadRequestException("Each approved email domain must be a valid domain name.");
  }
  return domain;
}

function parseHours(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 8_760) {
    throw new BadRequestException(`${label} must be between 1 and 8760 hours.`);
  }
  return value;
}

function parseRetentionDays(value: unknown, label: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 36_500) {
    throw new BadRequestException(`${label} must be between 1 and 36500 days, or set to keep forever.`);
  }
  return value;
}

function parseTargetMinutes(value: unknown, fallback: number, label: string): number {
  const minutes = value ?? fallback;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 15 || minutes > 525_600) {
    throw new BadRequestException(`${label} must be between 15 minutes and 8760 hours.`);
  }
  return minutes;
}

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value.trim() });
    return true;
  } catch {
    return false;
  }
}

function isClockTime(value: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function clockMinutes(value: string): number {
  const [hour, minute] = value.split(":").map(Number);
  return hour! * 60 + minute!;
}

function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month! - 1 && date.getUTCDate() === day;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
