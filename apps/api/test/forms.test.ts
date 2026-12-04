import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.ts";
import type { DatabaseService } from "../src/database/database.service.ts";
import { AdminFormsController } from "../src/forms/admin-forms.controller.ts";
import { OrganizationFormsService } from "../src/forms/organization-forms.service.ts";
import { parseFieldDefinitions, parseTicketFieldValues, parseUpdateCategory } from "../src/forms/forms.validation.ts";
import { TicketsService } from "../src/tickets/tickets.service.ts";
import type { TicketsRepository } from "../src/tickets/tickets.repository.ts";
import type { TicketView } from "../src/tickets/ticket.types.ts";

const equipmentFields = [
  { key: "itemName", label: "Item requested", type: "text", required: true, maxLength: 120 },
  { key: "quantity", label: "Quantity", type: "number", required: true, min: 1, max: 1000 },
  { key: "businessReason", label: "Business reason", type: "textarea", required: true, maxLength: 1000 },
  { key: "neededBy", label: "Needed by", type: "date", required: false },
  { key: "deliveryLocation", label: "Delivery location", type: "text", required: false, maxLength: 200 },
];

test("form definitions validate supported types, limits, unique keys, and dropdown choices", () => {
  assert.equal(parseFieldDefinitions(equipmentFields).length, 5);
  assert.throws(() => parseFieldDefinitions([
    { key: "field_one", label: "First", type: "text", required: false },
    { key: "field_one", label: "Second", type: "number", required: false },
  ]), /unique/i);
  assert.throws(() => parseFieldDefinitions([
    { key: "asset", label: "Asset", type: "select", required: true, options: ["Laptop"] },
  ]), /between 2 and 20/i);
  assert.throws(() => parseFieldDefinitions([
    { key: "quantity", label: "Quantity", type: "number", required: false, min: 10, max: 1 },
  ]), /minimum cannot be greater/i);
});

test("conditional fields depend on earlier dropdown choices and reject invalid dependencies", () => {
  const fields = parseFieldDefinitions([
    { key: "requestType", label: "Request type", type: "select", required: true, options: ["New", "Replacement"] },
    { key: "replacementModel", label: "Replacement model", type: "select", required: true, options: ["Laptop", "Monitor"], visibleWhen: { fieldKey: "requestType", equals: "Replacement" } },
    { key: "serialNumber", label: "Serial number", type: "text", required: true, visibleWhen: { fieldKey: "replacementModel", equals: "Monitor" } },
  ]);
  assert.deepEqual(fields[1]?.visibleWhen, { fieldKey: "requestType", equals: "Replacement" });

  assert.throws(() => parseFieldDefinitions([
    { key: "assetTag", label: "Asset tag", type: "text", required: false, visibleWhen: { fieldKey: "deviceType", equals: "Laptop" } },
    { key: "deviceType", label: "Device type", type: "select", required: true, options: ["Laptop", "Monitor"] },
  ]), /earlier dropdown/i);
  assert.throws(() => parseFieldDefinitions([
    { key: "quantity", label: "Quantity", type: "number", required: false },
    { key: "assetTag", label: "Asset tag", type: "text", required: false, visibleWhen: { fieldKey: "quantity", equals: "2" } },
  ]), /earlier dropdown/i);
  assert.throws(() => parseFieldDefinitions([
    { key: "deviceType", label: "Device type", type: "select", required: true, options: ["Laptop", "Monitor"] },
    { key: "assetTag", label: "Asset tag", type: "text", required: false, visibleWhen: { fieldKey: "deviceType", equals: "Tablet" } },
  ]), /match an option/i);
});

test("only visible request fields are validated and persisted", () => {
  const fields = parseFieldDefinitions([
    { key: "requestType", label: "Request type", type: "select", required: true, options: ["New", "Replacement"] },
    { key: "replacementModel", label: "Replacement model", type: "select", required: true, options: ["Laptop", "Monitor"], visibleWhen: { fieldKey: "requestType", equals: "Replacement" } },
    { key: "serialNumber", label: "Serial number", type: "text", required: true, visibleWhen: { fieldKey: "replacementModel", equals: "Monitor" } },
  ]);

  assert.deepEqual(parseTicketFieldValues(fields, {
    requestType: "New",
    replacementModel: "Laptop",
    serialNumber: "OLD-123",
  }), { requestType: "New" });
  assert.deepEqual(parseTicketFieldValues(fields, {
    requestType: "Replacement",
    replacementModel: "Laptop",
    serialNumber: "OLD-123",
  }), { requestType: "Replacement", replacementModel: "Laptop" });
  assert.throws(() => parseTicketFieldValues(fields, {
    requestType: "Replacement",
    replacementModel: "Monitor",
  }), /Serial number is required/i);
  assert.deepEqual(parseTicketFieldValues(fields, {
    requestType: "Replacement",
    replacementModel: "Monitor",
    serialNumber: "  SN-42 ",
  }), { requestType: "Replacement", replacementModel: "Monitor", serialNumber: "SN-42" });
});

test("ticket field values are normalized and checked against the organization form", () => {
  const fields = parseFieldDefinitions(equipmentFields);
  assert.deepEqual(parseTicketFieldValues(fields, {
    itemName: "  Laptop  ",
    quantity: "2",
    businessReason: " New starter equipment ",
    neededBy: "2027-01-15",
    deliveryLocation: " Floor 2 ",
  }), {
    itemName: "Laptop",
    quantity: 2,
    businessReason: "New starter equipment",
    neededBy: "2027-01-15",
    deliveryLocation: "Floor 2",
  });
  assert.throws(() => parseTicketFieldValues(fields, { itemName: "Laptop" }), /Quantity is required/i);
  assert.throws(() => parseTicketFieldValues(fields, { itemName: "Laptop", quantity: "0", businessReason: "Needed" }), /at least 1/i);
  assert.throws(() => parseTicketFieldValues(fields, { itemName: "Laptop", quantity: 1, businessReason: "Needed", unknown: "value" }), /not part of this request form/i);
  assert.throws(() => parseTicketFieldValues(fields, { itemName: "Laptop", quantity: 1, businessReason: "Needed", neededBy: "2027-02-30" }), /valid calendar date/i);

  const choices = parseFieldDefinitions([{ key: "deviceType", label: "Device type", type: "select", required: true, options: ["Laptop", "Monitor"] }]);
  assert.deepEqual(parseTicketFieldValues(choices, { deviceType: "Monitor" }), { deviceType: "Monitor" });
  assert.throws(() => parseTicketFieldValues(choices, { deviceType: "Phone" }), /valid option/i);
});

test("ticket field validation reads the active category form definition from the database", async () => {
  const queries: Array<{ sql: string; values: unknown[] }> = [];
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      queries.push({ sql, values });
      return { rows: [{ form_definition: equipmentFields }] };
    },
  } as unknown as DatabaseService;
  const service = new OrganizationFormsService(database);
  const values = await service.validateTicketFields("equipment_request", {
    itemName: "Dock",
    quantity: 2,
    businessReason: "Hybrid setup",
  });
  assert.deepEqual(values, { itemName: "Dock", quantity: 2, businessReason: "Hybrid setup" });
  assert.match(queries[0]?.sql ?? "", /is_active = true/);
  assert.deepEqual(queries[0]?.values, ["equipment_request"]);
});

test("ticket creation applies category-specific normalization before persistence", async () => {
  let persistedFields: Record<string, string | number> | undefined;
  const repository = {
    create: async (_user: AuthUser, input: { customFields: Record<string, string | number> }) => {
      persistedFields = input.customFields;
      return {} as TicketView;
    },
  } as unknown as TicketsRepository;
  const forms = {
    validateTicketFields: async (categoryKey: string, fields: Record<string, unknown>) => {
      assert.equal(categoryKey, "visitor_access");
      assert.deepEqual(fields, { sponsor: "Taylor" });
      return { sponsor: "Taylor", visitDate: "2027-02-02" };
    },
  } as unknown as OrganizationFormsService;
  const service = new TicketsService(repository, forms);
  const requester: AuthUser = { id: "requester-id", email: "requester@example.test", displayName: "Requester", roles: ["requester"], teamIds: [] };

  await service.create(requester, {
    workspace: "requester",
    title: "Visitor access request",
    description: "Prepare a visitor badge.",
    categoryKey: "visitor_access",
    priorityKey: "normal",
    customFields: { sponsor: "Taylor" },
  });
  assert.deepEqual(persistedFields, { sponsor: "Taylor", visitDate: "2027-02-02" });
});

test("admin category updates save form definitions, routing, and active status together", async () => {
  const saved: Array<{ sql: string; values: unknown[] }> = [];
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      if (sql.includes("SELECT id FROM teams")) return { rows: [{ id: "team-id" }] };
      if (sql.includes("SELECT id, is_active FROM ticket_categories")) return { rows: [{ id: "category-id", is_active: true }] };
      if (sql.includes("UPDATE ticket_categories")) {
        saved.push({ sql, values });
        return { rows: [{
          id: "category-id",
          key: "equipment_request",
          name: "Equipment request",
          description: "",
          default_team_id: "team-id",
          team_key: "it-support",
          team_name: "IT Support",
          team_is_active: true,
          is_active: true,
          sort_order: 30,
          form_definition: JSON.parse(String(values[6])),
        }] };
      }
      return { rows: [] };
    },
  } as unknown as DatabaseService;
  const service = new OrganizationFormsService(database);
  const category = await service.updateCategory("equipment_request", parseUpdateCategory({
    name: "Equipment request",
    description: "Request work equipment.",
    defaultTeamId: "e4101925-cbc8-4661-b4c8-89e2a0147544",
    isActive: true,
    sortOrder: 30,
    fields: equipmentFields,
  }));

  assert.equal(category.teamName, "IT Support");
  assert.equal(category.fields.length, 5);
  assert.equal(saved.length, 1);
  assert.match(saved[0]?.sql ?? "", /form_definition = \$7::jsonb/);
  assert.deepEqual(JSON.parse(String(saved[0]?.values[6])), parseFieldDefinitions(equipmentFields));
});

test("an admin cannot deactivate the last active request category", async () => {
  const database = {
    query: async (sql: string) => {
      if (sql.includes("SELECT id FROM teams")) return { rows: [{ id: "team-id" }] };
      if (sql.includes("SELECT id, is_active FROM ticket_categories")) return { rows: [{ id: "category-id", is_active: true }] };
      if (sql.includes("SELECT count(*)")) return { rows: [{ remaining: 0 }] };
      throw new Error("Unexpected database write");
    },
  } as unknown as DatabaseService;
  const service = new OrganizationFormsService(database);
  await assert.rejects(service.updateCategory("equipment_request", parseUpdateCategory({
    name: "Equipment request",
    defaultTeamId: "e4101925-cbc8-4661-b4c8-89e2a0147544",
    isActive: false,
    sortOrder: 30,
    fields: [],
  })), /At least one ticket category must remain active/i);
});

test("only admins can manage category forms", async () => {
  let serviceCalled = false;
  const forms = {
    requireAdministrator(user: AuthUser) {
      if (!user.roles.includes("admin")) throw new ForbiddenException();
    },
    listForAdmin: async () => { serviceCalled = true; return { categories: [], teams: [] }; },
  } as unknown as OrganizationFormsService;
  const controller = new AdminFormsController(forms);
  const requester: AuthUser = { id: "requester-id", email: "requester@example.test", displayName: "Requester", roles: ["requester"], teamIds: [] };

  await assert.rejects(controller.list(requester), ForbiddenException);
  assert.equal(serviceCalled, false);
});
