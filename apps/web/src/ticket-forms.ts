export type TicketFormFieldType = "text" | "textarea" | "number" | "date" | "select";

export type TicketFormFieldVisibility = { fieldKey: string; equals: string };

export type TicketFormField = {
  key: string;
  label: string;
  type: TicketFormFieldType;
  required: boolean;
  visibleWhen?: TicketFormFieldVisibility;
  helpText?: string;
  options?: string[];
  maxLength?: number;
  min?: number;
  max?: number;
};

export type TicketFormCategory = {
  id: string;
  key: string;
  name: string;
  description: string;
  defaultTeamId: string;
  teamKey: string;
  teamName: string;
  teamIsActive: boolean;
  isActive: boolean;
  sortOrder: number;
  fields: TicketFormField[];
};

export type TicketFormTeam = { id: string; key: string; name: string };

export const defaultTicketFormCategories: TicketFormCategory[] = [
  { id: "", key: "report_issue", name: "Report an issue", description: "Report a technical issue.", defaultTeamId: "", teamKey: "it-support", teamName: "IT Support", teamIsActive: true, isActive: true, sortOrder: 10, fields: [] },
  { id: "", key: "software_access", name: "Software & access", description: "Request software or access to a system.", defaultTeamId: "", teamKey: "it-support", teamName: "IT Support", teamIsActive: true, isActive: true, sortOrder: 20, fields: [] },
  {
    id: "", key: "equipment_request", name: "Equipment request", description: "Request equipment for your work.", defaultTeamId: "", teamKey: "it-support", teamName: "IT Support", teamIsActive: true, isActive: true, sortOrder: 30,
    fields: [
      { key: "itemName", label: "Item requested", type: "text", required: true, maxLength: 120 },
      { key: "quantity", label: "Quantity", type: "number", required: true, min: 1, max: 1000 },
      { key: "businessReason", label: "Business reason", type: "textarea", required: true, maxLength: 1000 },
      { key: "neededBy", label: "Needed by", type: "date", required: false },
      { key: "deliveryLocation", label: "Delivery location", type: "text", required: false, maxLength: 200 },
    ],
  },
  { id: "", key: "general_help", name: "General help", description: "Ask the IT team a question.", defaultTeamId: "", teamKey: "it-support", teamName: "IT Support", teamIsActive: true, isActive: true, sortOrder: 40, fields: [] },
];

export function ticketFieldValuesToPayload(fields: TicketFormField[], values: Record<string, string>): Record<string, string | number> {
  const result: Record<string, string | number> = {};
  for (const field of visibleTicketFormFields(fields, values)) {
    const value = values[field.key] ?? "";
    if (!value.trim()) continue;
    result[field.key] = field.type === "number" ? Number(value) : value;
  }
  return result;
}

export function visibleTicketFormFields(fields: TicketFormField[], values: Record<string, string>): TicketFormField[] {
  const visibleKeys = new Set<string>();
  for (const field of fields) {
    if (!field.visibleWhen || (visibleKeys.has(field.visibleWhen.fieldKey) && values[field.visibleWhen.fieldKey] === field.visibleWhen.equals)) {
      visibleKeys.add(field.key);
    }
  }
  return fields.filter((field) => visibleKeys.has(field.key));
}

export function visibleTicketFieldValues(fields: TicketFormField[], values: Record<string, string>): Record<string, string> {
  const visibleKeys = new Set(visibleTicketFormFields(fields, values).map((field) => field.key));
  return Object.fromEntries(Object.entries(values).filter(([key]) => visibleKeys.has(key)));
}

export function labelForTicketField(fieldKey: string, fields: TicketFormField[]): string {
  return fields.find((field) => field.key === fieldKey)?.label
    ?? fieldKey.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
}
