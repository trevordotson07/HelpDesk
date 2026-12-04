import type { EmailTemplates } from "./settings.types.js";

export const DEFAULT_EMAIL_TEMPLATES: EmailTemplates = {
  newTicketSubject: "New ticket HD-{{ticket_number}}: {{ticket_title}}",
  newTicketBody: [
    "Ticket HD-{{ticket_number}}: {{ticket_title}}",
    "Team: {{team_name}}",
    "Priority: {{priority}}",
    "Requester: {{requester_name}}",
    "",
    "{{ticket_description}}",
    "",
    "Open HelpDesk: {{app_url}}",
  ].join("\n"),
  publicReplySubject: "New reply on HD-{{ticket_number}}: {{ticket_title}}",
  publicReplyBody: [
    "A new public reply was added to ticket HD-{{ticket_number}}: {{ticket_title}}",
    "Team: {{team_name}}",
    "From: {{reply_author}}",
    "",
    "{{reply_body}}",
    "",
    "Open HelpDesk: {{app_url}}",
  ].join("\n"),
  resolvedSubject: "Ticket HD-{{ticket_number}} resolved: {{ticket_title}}",
  resolvedBody: [
    "Your ticket HD-{{ticket_number}} has been resolved.",
    "Title: {{ticket_title}}",
    "Team: {{team_name}}",
    "",
    "It will stay resolved for {{close_period}} before it closes. You can reopen it from HelpDesk while it is still resolved.",
    "",
    "Open HelpDesk: {{app_url}}",
  ].join("\n"),
  closedSubject: "Ticket HD-{{ticket_number}} closed: {{ticket_title}}",
  closedBody: [
    "Ticket HD-{{ticket_number}} is now closed.",
    "Title: {{ticket_title}}",
    "Team: {{team_name}}",
    "",
    "If you still need help, submit a new request in HelpDesk.",
    "",
    "{{feedback_invitation}}",
    "",
    "Open HelpDesk: {{app_url}}",
  ].join("\n"),
  slaAtRiskSubject: "Service target approaching for HD-{{ticket_number}}: {{ticket_title}}",
  slaAtRiskBody: [
    "The {{target_name}} service target is approaching for ticket HD-{{ticket_number}}.",
    "Title: {{ticket_title}}",
    "Team: {{team_name}}",
    "Requester: {{requester_name}}",
    "",
    "Open HelpDesk: {{app_url}}",
  ].join("\n"),
  slaBreachedSubject: "Service target missed for HD-{{ticket_number}}: {{ticket_title}}",
  slaBreachedBody: [
    "The {{target_name}} service target has been missed for ticket HD-{{ticket_number}}.",
    "Title: {{ticket_title}}",
    "Team: {{team_name}}",
    "Requester: {{requester_name}}",
    "",
    "Open HelpDesk: {{app_url}}",
  ].join("\n"),
};

export const EMAIL_TEMPLATE_PLACEHOLDERS = [
  "ticket_number", "ticket_title", "ticket_description", "team_name", "priority",
  "requester_name", "app_url", "reply_author", "reply_body", "close_period", "target_name", "feedback_invitation",
] as const;

export const EMAIL_TEMPLATE_ALLOWED: Record<keyof EmailTemplates, readonly string[]> = {
  newTicketSubject: ["ticket_number", "ticket_title", "team_name", "priority", "requester_name", "app_url"],
  newTicketBody: ["ticket_number", "ticket_title", "ticket_description", "team_name", "priority", "requester_name", "app_url"],
  publicReplySubject: ["ticket_number", "ticket_title", "team_name", "requester_name", "reply_author", "app_url"],
  publicReplyBody: ["ticket_number", "ticket_title", "team_name", "requester_name", "reply_author", "reply_body", "app_url"],
  resolvedSubject: ["ticket_number", "ticket_title", "team_name", "requester_name", "app_url"],
  resolvedBody: ["ticket_number", "ticket_title", "team_name", "requester_name", "close_period", "app_url"],
  closedSubject: ["ticket_number", "ticket_title", "team_name", "requester_name", "app_url"],
  closedBody: ["ticket_number", "ticket_title", "team_name", "requester_name", "app_url", "feedback_invitation"],
  slaAtRiskSubject: ["ticket_number", "ticket_title", "team_name", "target_name", "app_url"],
  slaAtRiskBody: ["ticket_number", "ticket_title", "team_name", "requester_name", "target_name", "app_url"],
  slaBreachedSubject: ["ticket_number", "ticket_title", "team_name", "target_name", "app_url"],
  slaBreachedBody: ["ticket_number", "ticket_title", "team_name", "requester_name", "target_name", "app_url"],
};

export function renderEmailTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_placeholder, key: string) => values[key] ?? "");
}

export function renderEmailSubject(template: string, values: Record<string, string>): string {
  return renderEmailTemplate(template, values).replace(/[\r\n]+/g, " ").trim();
}
