import type { AuthUser } from "./auth.types.js";

export const PERMISSION_CATALOG = [
  { key: "tickets.view_own", group: "Tickets", label: "View own and followed tickets" },
  { key: "tickets.view_team", group: "Tickets", label: "View tickets routed to assigned teams" },
  { key: "tickets.view_all", group: "Tickets", label: "View all organization tickets" },
  { key: "tickets.create", group: "Tickets", label: "Create tickets" },
  { key: "tickets.reply", group: "Tickets", label: "Send public replies" },
  { key: "tickets.internal_note", group: "Tickets", label: "Add private agent notes" },
  { key: "tickets.claim", group: "Tickets", label: "Claim team tickets" },
  { key: "tickets.assign", group: "Tickets", label: "Assign and transfer tickets" },
  { key: "tickets.edit", group: "Tickets", label: "Edit ticket details" },
  { key: "tickets.change_status", group: "Tickets", label: "Change ticket status" },
  { key: "tickets.reopen", group: "Tickets", label: "Reopen tickets" },
  { key: "tickets.manage_followers", group: "Tickets", label: "Manage ticket followers" },
  { key: "tickets.upload", group: "Tickets", label: "Upload ticket attachments" },
  { key: "knowledge.draft", group: "Help center", label: "Write help article drafts" },
  { key: "knowledge.publish", group: "Help center", label: "Publish and manage help articles" },
  { key: "admin.people", group: "Administration", label: "Manage accounts" },
  { key: "admin.roles", group: "Administration", label: "Manage roles and permissions" },
  { key: "admin.forms", group: "Administration", label: "Manage forms and categories" },
  { key: "admin.teams", group: "Administration", label: "Manage teams and routing" },
  { key: "admin.settings", group: "Administration", label: "Manage organization settings" },
  { key: "admin.branding", group: "Administration", label: "Manage organization branding" },
  { key: "admin.saved_replies", group: "Administration", label: "Manage saved replies" },
] as const;

export type PermissionKey = typeof PERMISSION_CATALOG[number]["key"];

const requesterPermissions: readonly PermissionKey[] = [
  "tickets.view_own", "tickets.create", "tickets.reply", "tickets.reopen", "tickets.upload",
];

const agentPermissions: readonly PermissionKey[] = [
  "tickets.view_team", "tickets.reply", "tickets.internal_note", "tickets.claim", "tickets.assign",
  "tickets.edit", "tickets.change_status", "tickets.reopen", "tickets.manage_followers", "tickets.upload", "knowledge.draft",
];

export const SYSTEM_ROLE_PERMISSIONS: Record<string, readonly PermissionKey[]> = {
  requester: requesterPermissions,
  agent: agentPermissions,
  admin: PERMISSION_CATALOG.map(({ key }) => key),
};

export function hasPermission(user: AuthUser, permission: PermissionKey | string): boolean {
  const effective = user.permissions ?? user.roles.flatMap((role) => SYSTEM_ROLE_PERMISSIONS[role] ?? []);
  return effective.includes(permission);
}

export function canUseWorkspace(user: AuthUser, workspace: "requester" | "agent" | "admin"): boolean {
  const required = workspace === "requester"
    ? "tickets.view_own"
    : workspace === "agent"
      ? "tickets.view_team"
      : "tickets.view_all";
  return hasPermission(user, required);
}

export function requiresElevatedRoleAssignment(permissions: readonly string[]): boolean {
  return permissions.some((permission) => permission.startsWith("admin.") || permission === "tickets.view_all");
}
