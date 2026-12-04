import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.js";
import { AdminRolesService } from "../src/auth/admin-roles.service.js";
import { parseCreateRole, parseUpdateRole } from "../src/auth/admin-roles.validation.js";
import type { DatabaseService } from "../src/database/database.service.js";

const admin: AuthUser = {
  id: "admin-id",
  email: "admin@example.test",
  displayName: "Admin",
  roles: ["admin"],
  teamIds: [],
};

test("custom role validation accepts catalog permissions and requires a ticket visibility scope", () => {
  assert.deepEqual(parseCreateRole({
    name: "Equipment Coordinator",
    description: "Can coordinate equipment requests.",
    permissions: ["tickets.view_team", "tickets.reply"],
  }), {
    name: "Equipment Coordinator",
    description: "Can coordinate equipment requests.",
    permissions: ["tickets.view_team", "tickets.reply"],
  });
  assert.throws(() => parseCreateRole({ name: "No scope", permissions: ["tickets.reply"] }), /visibility scope/i);
  assert.throws(() => parseUpdateRole({ name: "Invalid", permissions: ["all"] }), /available list/i);
  assert.throws(() => parseCreateRole({ name: "Duplicate", permissions: ["tickets.view_own", "tickets.view_own"] }), /available list/i);
});

test("custom roles are stored as permission arrays and use a stable name key", async () => {
  let recorded: { sql: string; values: unknown[] } | null = null;
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      recorded = { sql, values };
      return { rows: [{ key: "equipment_coordinator", name: "Equipment Coordinator", description: "Can coordinate equipment requests.", permissions: ["tickets.view_team", "tickets.reply"], is_system: false }], rowCount: 1 };
    },
  } as unknown as DatabaseService;
  const result = await new AdminRolesService(database).create(admin, parseCreateRole({
    name: "Equipment Coordinator",
    description: "Can coordinate equipment requests.",
    permissions: ["tickets.view_team", "tickets.reply"],
  }));
  assert.equal(result.key, "equipment_coordinator");
  assert.deepEqual(result.permissions, ["tickets.view_team", "tickets.reply"]);
  assert.match(recorded?.sql ?? "", /INSERT INTO roles/);
  assert.equal(recorded?.values[0], "equipment_coordinator");
});

test("adding team visibility to an assigned role joins its users to the default team", async () => {
  const queries: string[] = [];
  const client = {
    query: async (sql: string) => {
      queries.push(sql);
      if (sql.includes("FROM roles WHERE key = $1 FOR UPDATE")) {
        return { rows: [{ key: "team_reader", name: "Team reader", description: "", permissions: ["tickets.view_own"], is_system: false }], rowCount: 1 };
      }
      if (sql.includes("UPDATE roles")) {
        return { rows: [{ key: "team_reader", name: "Team reader", description: "", permissions: ["tickets.view_team"], is_system: false }], rowCount: 1 };
      }
      if (sql.includes("SELECT id FROM teams")) return { rows: [{ id: "default-team" }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  };
  const database = {
    transaction: async (operation: (transactionClient: typeof client) => Promise<unknown>) => operation(client),
  } as unknown as DatabaseService;

  await new AdminRolesService(database).update(admin, "team_reader", parseUpdateRole({ name: "Team reader", permissions: ["tickets.view_team"] }));
  assert.ok(queries.some((sql) => sql.includes("INSERT INTO team_memberships")));
});

test("role endpoints require the role-management permission", async () => {
  const database = { query: async () => { throw new Error("database should not be reached"); } } as unknown as DatabaseService;
  const service = new AdminRolesService(database);
  const requester: AuthUser = { ...admin, roles: ["requester"] };
  await assert.rejects(service.list(requester), ForbiddenException);
  await assert.rejects(service.create(requester, parseCreateRole({ name: "Team viewer", permissions: ["tickets.view_team"] })), ForbiddenException);
});
