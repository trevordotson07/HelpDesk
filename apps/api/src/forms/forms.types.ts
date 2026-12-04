export type TicketFormFieldType = "text" | "textarea" | "number" | "date" | "select";

export interface TicketFormFieldVisibility {
  fieldKey: string;
  equals: string;
}

export interface TicketFormFieldDefinition {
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
}

export interface TicketFormCategory {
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
  fields: TicketFormFieldDefinition[];
}

export interface TicketFormTeam {
  id: string;
  key: string;
  name: string;
}

export interface AdminTicketForms {
  categories: TicketFormCategory[];
  teams: TicketFormTeam[];
}

export interface UpdateTicketFormCategory {
  name: string;
  description: string;
  defaultTeamId: string;
  isActive: boolean;
  sortOrder: number;
  fields: TicketFormFieldDefinition[];
}

export interface CreateTicketFormCategory {
  name: string;
  description: string;
  defaultTeamId: string;
}
