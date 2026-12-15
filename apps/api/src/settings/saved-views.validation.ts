import { BadRequestException } from "@nestjs/common";

export interface SavedViewInput {
  id: string;
  name: string;
  color: string;
  priorityKeys: string[];
  statusKeys?: string[];
  teamIds?: string[];
  assignee?: "any" | "me" | "unassigned";
  overdueOnly?: boolean;
}

const allowedPriorities = new Set(["urgent", "high", "normal", "low"]);
const allowedStatuses = new Set(["new", "in_progress", "waiting_on_requester", "resolved", "closed", "cancelled"]);

export const DEFAULT_SAVED_VIEWS: SavedViewInput[] = [
  { id: "saved-view-high-priority", name: "High priority", color: "#5796bf", priorityKeys: ["high", "urgent"] },
  { id: "saved-view-urgent", name: "Urgent", color: "#d66a66", priorityKeys: ["urgent"] },
];

export function parseSavedViews(value: unknown): SavedViewInput[] {
  if (!Array.isArray(value) || value.length > 12) {
    throw new BadRequestException("Add no more than 12 saved views.");
  }
  const views = value.map((item): SavedViewInput => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new BadRequestException("Enter valid saved view details.");
    }
    const record = item as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const color = typeof record.color === "string" ? record.color.trim() : "";
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/i.test(id)) throw new BadRequestException("Choose a valid saved view identifier.");
    if (!name || name.length > 60) throw new BadRequestException("Saved view names must be 1 to 60 characters.");
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new BadRequestException("Choose a valid six-digit saved view color.");
    if (!Array.isArray(record.priorityKeys) || record.priorityKeys.length === 0 || record.priorityKeys.length > allowedPriorities.size ||
        record.priorityKeys.some((key) => typeof key !== "string" || !allowedPriorities.has(key))) {
      throw new BadRequestException("Choose at least one valid priority for each saved view.");
    }
    const priorityKeys = [...new Set(record.priorityKeys as string[])];
    if (priorityKeys.length !== record.priorityKeys.length) throw new BadRequestException("Remove duplicate priorities from saved views.");
    const statusKeys = record.statusKeys ?? [];
    if (!Array.isArray(statusKeys) || statusKeys.length > allowedStatuses.size || statusKeys.some((key) => typeof key !== "string" || !allowedStatuses.has(key)) || new Set(statusKeys).size !== statusKeys.length) {
      throw new BadRequestException("Choose valid ticket statuses without duplicates.");
    }
    const teamIds = record.teamIds ?? [];
    if (!Array.isArray(teamIds) || teamIds.length > 20 || teamIds.some((teamId) => typeof teamId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(teamId)) || new Set(teamIds).size !== teamIds.length) {
      throw new BadRequestException("Choose valid teams without duplicates.");
    }
    const assignee = record.assignee ?? "any";
    if (assignee !== "any" && assignee !== "me" && assignee !== "unassigned") throw new BadRequestException("Choose a valid assignee filter.");
    const overdueOnly = record.overdueOnly ?? false;
    if (typeof overdueOnly !== "boolean") throw new BadRequestException("Choose whether the view includes only overdue tickets.");
    return {
      id, name, color: color.toLowerCase(), priorityKeys,
      ...(record.statusKeys !== undefined ? { statusKeys: statusKeys as string[] } : {}),
      ...(record.teamIds !== undefined ? { teamIds: teamIds as string[] } : {}),
      ...(record.assignee !== undefined ? { assignee } : {}),
      ...(record.overdueOnly !== undefined ? { overdueOnly } : {}),
    };
  });
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const view of views) {
    if (ids.has(view.id)) throw new BadRequestException("Saved view identifiers must be unique.");
    const normalizedName = view.name.toLowerCase();
    if (names.has(normalizedName)) throw new BadRequestException("Saved view names must be unique.");
    ids.add(view.id);
    names.add(normalizedName);
  }
  return views;
}
