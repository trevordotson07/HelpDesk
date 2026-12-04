import assert from "node:assert/strict";
import test from "node:test";
import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.js";
import { TeamsService } from "../src/teams/teams.service.js";
import { parseCreateTeam, parseUpdateTeam } from "../src/teams/teams.validation.js";
import type { DatabaseService } from "../src/database/database.service.js";

const admin: AuthUser = {
  id: "admin-id",
  email: "admin@example.test",
  displayName: "Admin",
  roles: ["admin"],
  teamIds: [],
};

const teamId = "d484853a-d726-4e39-9f70-649f1e5f4c05";
const agentId = "a30daf1c-e40a-4b99-97ca-7d8f6067a903";

test("team input requires a name, rejects duplicate memberships, and limits member IDs to UUIDs", () => {
  assert.deepEqual(parseCreateTeam({ name: " Workplace Tech ", description: " Supports devices " }), {
    name: "Workplace Tech", description: "Supports devices",
  });
  assert.throws(() => parseCreateTeam({ name: " " }), BadRequestException);
  assert.throws(() => parseUpdateTeam({ name: "Support", isActive: true, isDefault: false, agentIds: [agentId, agentId] }), /valid team members/i);
  assert.throws(() => parseUpdateTeam({ name: "Support", isActive: true, isDefault: false, agentIds: ["not-an-id"] }), /valid team members/i);
  assert.throws(() => parseUpdateTeam({ name: "Support", isActive: false, isDefault: true, agentIds: [] }), /default team must remain active/i);
});

test("team endpoints require the dedicated team-management permission", async () => {
  const database = { query: async () => { throw new Error("database should not be reached"); } } as unknown as DatabaseService;
  const service = new TeamsService(database);
  const requester: AuthUser = { ...admin, roles: ["requester"], permissions: ["tickets.view_own"] };
  await assert.rejects(service.list(requester), ForbiddenException);
  await assert.rejects(service.create(requester, parseCreateTeam({ name: "Support" })), ForbiddenException);
});

test("changing the default team and memberships happens in one transaction", async () => {
  const queries: string[] = [];
  const client = {
    query: async (sql: string) => {
      queries.push(sql);
      if (sql.includes("FROM organizations WHERE id = 1")) return { rows: [{ id: 1 }], rowCount: 1 };
      if (sql.includes("FROM teams WHERE id = $1 FOR UPDATE")) return { rows: [{ id: teamId, key: "workplace", name: "Workplace", description: null, is_default: false, is_active: true }], rowCount: 1 };
      if (sql.includes("FROM ticket_categories")) return { rows: [{ count: 0 }], rowCount: 1 };
      if (sql.includes("SELECT account.id")) return { rows: [{ id: agentId }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  };
  const database = {
    transaction: async (operation: (transactionClient: typeof client) => Promise<unknown>) => operation(client),
    query: async (sql: string) => {
      if (sql.includes("FROM teams")) return { rows: [], rowCount: 0 };
      if (sql.includes("FROM users account")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 0 };
    },
  } as unknown as DatabaseService;

  await new TeamsService(database).update(admin, teamId, {
    name: "Workplace Technology", description: "", isActive: true, isDefault: true, agentIds: [agentId],
  });
  const switchDefault = queries.findIndex((sql) => sql.includes("UPDATE teams SET is_default = false"));
  const updateTeam = queries.findIndex((sql) => sql.includes("SET name = $2, description = $3"));
  const clearMemberships = queries.findIndex((sql) => sql.includes("DELETE FROM team_memberships"));
  const addMemberships = queries.findIndex((sql) => sql.includes("INSERT INTO team_memberships"));
  assert.ok(switchDefault >= 0 && switchDefault < updateTeam);
  assert.ok(updateTeam < clearMemberships && clearMemberships < addMemberships);
});

test("the default team cannot be deactivated or unset", async () => {
  const queries: string[] = [];
  const client = {
    query: async (sql: string) => {
      queries.push(sql);
      if (sql.includes("FROM organizations WHERE id = 1")) return { rows: [{ id: 1 }], rowCount: 1 };
      if (sql.includes("FROM teams WHERE id = $1 FOR UPDATE")) return { rows: [{ id: teamId, key: "support", name: "Support", description: null, is_default: true, is_active: true }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  };
  const database = { transaction: async (operation: (transactionClient: typeof client) => Promise<unknown>) => operation(client) } as unknown as DatabaseService;
  const service = new TeamsService(database);
  await assert.rejects(service.update(admin, teamId, { name: "Support", description: "", isActive: false, isDefault: false, agentIds: [] }), BadRequestException);
  assert.equal(queries.some((sql) => sql.includes("UPDATE teams")), false);
});

test("a team with active category routes cannot be deactivated", async () => {
  const client = {
    query: async (sql: string) => {
      if (sql.includes("FROM organizations WHERE id = 1")) return { rows: [{ id: 1 }], rowCount: 1 };
      if (sql.includes("FROM teams WHERE id = $1 FOR UPDATE")) return { rows: [{ id: teamId, key: "workplace", name: "Workplace", description: null, is_default: false, is_active: true }], rowCount: 1 };
      if (sql.includes("FROM ticket_categories")) return { rows: [{ count: 1 }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  };
  const database = { transaction: async (operation: (transactionClient: typeof client) => Promise<unknown>) => operation(client) } as unknown as DatabaseService;
  await assert.rejects(new TeamsService(database).update(admin, teamId, {
    name: "Workplace", description: "", isActive: false, isDefault: false, agentIds: [],
  }), ConflictException);
});
