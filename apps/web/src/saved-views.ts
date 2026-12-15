export type SavedView = {
  id: string;
  name: string;
  color: string;
  priorityKeys: string[];
  statusKeys?: string[];
  teamIds?: string[];
  assignee?: "any" | "me" | "unassigned";
  overdueOnly?: boolean;
};

export type SavedViewsResponse = {
  savedViews: SavedView[];
  organizationSavedViews: SavedView[];
  customSavedViews: SavedView[];
  disabledOrganizationViewIds: string[];
  isPersonalized: boolean;
};

export const defaultSavedViews: SavedView[] = [
  { id: "saved-view-high-priority", name: "High priority", color: "#5796bf", priorityKeys: ["high", "urgent"] },
  { id: "saved-view-urgent", name: "Urgent", color: "#d66a66", priorityKeys: ["urgent"] },
];

export const savedViewPriorityOptions = [
  { key: "urgent", label: "Urgent" },
  { key: "high", label: "High" },
  { key: "normal", label: "Normal" },
  { key: "low", label: "Low" },
] as const;

export function priorityKeyForTicket(priorityKey: string | undefined, priority: string): string {
  return (priorityKey || priority).toLowerCase();
}
