import { BadRequestException } from "@nestjs/common";
import type { CreateTicketFormCategory, TicketFormFieldDefinition, TicketFormFieldType, UpdateTicketFormCategory } from "./forms.types.js";

const fieldTypes = new Set<TicketFormFieldType>(["text", "textarea", "number", "date", "select"]);

export function parseFieldDefinitions(value: unknown): TicketFormFieldDefinition[] {
  if (!Array.isArray(value) || value.length > 20) {
    throw new BadRequestException("A form can include up to 20 custom fields.");
  }

  const keys = new Set<string>();
  const fieldsByKey = new Map<string, TicketFormFieldDefinition>();
  return value.map((item, index) => {
    if (!isRecord(item)) throw new BadRequestException(`Form field ${index + 1} is invalid.`);
    const key = typeof item.key === "string" ? item.key.trim() : "";
    const label = parseText(item.label, `Form field ${index + 1} label`, 1, 80);
    if (!/^[a-z][A-Za-z0-9_]{0,39}$/.test(key)) {
      throw new BadRequestException(`The key for ${label} must start with a lowercase letter and contain only letters, numbers, and underscores.`);
    }
    if (keys.has(key)) throw new BadRequestException("Form field keys must be unique.");
    keys.add(key);

    if (typeof item.type !== "string" || !fieldTypes.has(item.type as TicketFormFieldType)) {
      throw new BadRequestException(`Choose a supported field type for ${label}.`);
    }
    if (typeof item.required !== "boolean") throw new BadRequestException(`${label} must be marked required or optional.`);

    const type = item.type as TicketFormFieldType;
    const field: TicketFormFieldDefinition = { key, label, type, required: item.required };
    if (item.visibleWhen !== undefined) {
      if (!isRecord(item.visibleWhen)) throw new BadRequestException(`${label} visibility rule is invalid.`);
      const parentKey = typeof item.visibleWhen.fieldKey === "string" ? item.visibleWhen.fieldKey.trim() : "";
      const parent = fieldsByKey.get(parentKey);
      if (!parent || parent.type !== "select") {
        throw new BadRequestException(`${label} must depend on an earlier dropdown field.`);
      }
      const equals = parseText(item.visibleWhen.equals, `${label} visibility choice`, 1, 100);
      if (!parent.options?.includes(equals)) {
        throw new BadRequestException(`${label} visibility choice must match an option in ${parent.label}.`);
      }
      field.visibleWhen = { fieldKey: parentKey, equals };
    }

    const helpText = optionalText(item.helpText, `${label} help text`, 300);
    if (helpText) field.helpText = helpText;

    if (type === "select") {
      if (!Array.isArray(item.options) || item.options.length < 2 || item.options.length > 20) {
        throw new BadRequestException(`${label} needs between 2 and 20 choices.`);
      }
      const options = item.options.map((option, optionIndex) => parseText(option, `${label} choice ${optionIndex + 1}`, 1, 100));
      if (new Set(options.map((option) => option.toLocaleLowerCase())).size !== options.length) {
        throw new BadRequestException(`${label} choices must be unique.`);
      }
      field.options = options;
    } else if (item.options !== undefined) {
      throw new BadRequestException(`Only dropdown fields can include choices.`);
    }

    if (type === "text" || type === "textarea") {
      if (item.maxLength !== undefined) field.maxLength = parseInteger(item.maxLength, `${label} maximum length`, 1, 10_000);
    } else if (item.maxLength !== undefined) {
      throw new BadRequestException(`${label} does not support a text length limit.`);
    }

    if (type === "number") {
      if (item.min !== undefined) field.min = parseFiniteNumber(item.min, `${label} minimum`, -1_000_000_000, 1_000_000_000);
      if (item.max !== undefined) field.max = parseFiniteNumber(item.max, `${label} maximum`, -1_000_000_000, 1_000_000_000);
      if (field.min !== undefined && field.max !== undefined && field.min > field.max) {
        throw new BadRequestException(`${label} minimum cannot be greater than its maximum.`);
      }
    } else if (item.min !== undefined || item.max !== undefined) {
      throw new BadRequestException(`${label} does not support a numeric range.`);
    }

    fieldsByKey.set(key, field);
    return field;
  });
}

export function parseUpdateCategory(value: unknown): UpdateTicketFormCategory {
  if (!isRecord(value)) throw new BadRequestException("Category settings are required.");
  if (typeof value.isActive !== "boolean") throw new BadRequestException("Choose whether this category is active.");
  return {
    name: parseText(value.name, "Category name", 1, 80),
    description: optionalText(value.description, "Category description", 250) ?? "",
    defaultTeamId: parseUuid(value.defaultTeamId, "team"),
    isActive: value.isActive,
    sortOrder: value.sortOrder === undefined ? 100 : parseInteger(value.sortOrder, "Category order", 0, 32_767),
    fields: parseFieldDefinitions(value.fields),
  };
}

export function parseCreateCategory(value: unknown): CreateTicketFormCategory {
  if (!isRecord(value)) throw new BadRequestException("Category details are required.");
  return {
    name: parseText(value.name, "Category name", 1, 80),
    description: optionalText(value.description, "Category description", 250) ?? "",
    defaultTeamId: parseUuid(value.defaultTeamId, "team"),
  };
}

export function parseTicketFieldValues(
  fields: TicketFormFieldDefinition[],
  value: unknown,
): Record<string, string | number> {
  if (!isRecord(value)) throw new BadRequestException("Ticket fields must be an object.");
  const definitionKeys = new Set(fields.map((field) => field.key));
  for (const key of Object.keys(value)) {
    if (!definitionKeys.has(key)) throw new BadRequestException(`The field ${key} is not part of this request form.`);
  }

  const normalized: Record<string, string | number> = {};
  for (const field of fields) {
    if (field.visibleWhen && normalized[field.visibleWhen.fieldKey] !== field.visibleWhen.equals) continue;
    const raw = value[field.key];
    const empty = raw === undefined || raw === null || raw === "";
    if (empty) {
      if (field.required) throw new BadRequestException(`${field.label} is required.`);
      continue;
    }

    if (field.type === "number") {
      const number = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : Number.NaN;
      if (!Number.isFinite(number)) throw new BadRequestException(`${field.label} must be a valid number.`);
      if (field.min !== undefined && number < field.min) throw new BadRequestException(`${field.label} must be at least ${field.min}.`);
      if (field.max !== undefined && number > field.max) throw new BadRequestException(`${field.label} must be no more than ${field.max}.`);
      normalized[field.key] = number;
      continue;
    }

    if (typeof raw !== "string") throw new BadRequestException(`${field.label} must be text.`);
    const text = raw.trim();
    if (!text) {
      if (field.required) throw new BadRequestException(`${field.label} is required.`);
      continue;
    }
    const maxLength = field.maxLength ?? (field.type === "textarea" ? 10_000 : 500);
    if (text.length > maxLength) throw new BadRequestException(`${field.label} must be ${maxLength} characters or fewer.`);

    if (field.type === "select" && !field.options?.includes(text)) {
      throw new BadRequestException(`Choose a valid option for ${field.label}.`);
    }
    if (field.type === "date" && !isCalendarDate(text)) {
      throw new BadRequestException(`${field.label} must be a valid calendar date.`);
    }
    normalized[field.key] = text;
  }
  return normalized;
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseText(value: unknown, label: string, minLength: number, maxLength: number): string {
  if (typeof value !== "string") throw new BadRequestException(`${label} is required.`);
  const result = value.trim();
  if (result.length < minLength || result.length > maxLength) {
    throw new BadRequestException(`${label} must be between ${minLength} and ${maxLength} characters.`);
  }
  return result;
}

function optionalText(value: unknown, label: string, maxLength: number): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new BadRequestException(`${label} must be text.`);
  const result = value.trim();
  if (result.length > maxLength) throw new BadRequestException(`${label} must be ${maxLength} characters or fewer.`);
  return result || undefined;
}

function parseInteger(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new BadRequestException(`${label} must be between ${min} and ${max}.`);
  }
  return value;
}

function parseFiniteNumber(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new BadRequestException(`${label} must be between ${min} and ${max}.`);
  }
  return value;
}

function parseUuid(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new BadRequestException(`Choose a valid ${label}.`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
