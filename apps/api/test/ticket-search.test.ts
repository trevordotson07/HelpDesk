import assert from "node:assert/strict";
import test from "node:test";
import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.js";
import type { DatabaseService } from "../src/database/database.service.js";
import { TicketsRepository } from "../src/tickets/tickets.repository.js";
import { TicketsService } from "../src/tickets/tickets.service.js";
import { parseBulkUpdateTicket, parseBulkUpdateTicketStatus, parseTicketSearchQuery } from "../src/tickets/ticket.validation.js";

const agent: AuthUser = {
  id: "agent-id",
  email: "agent@example.test",
  displayName: "Team Agent",
  roles: ["agent"],
  teamIds: ["team-one", "team-two"],
};

test("ticket search query trims and bounds input", () => {
  assert.equal(parseTicketSearchQuery("  laptop\n  request "), "laptop request");
  assert.throws(() => parseTicketSearchQuery(" "), BadRequestException);
  assert.throws(() => parseTicketSearchQuery("x"), BadRequestException);
  assert.throws(() => parseTicketSearchQuery("x".repeat(101)), BadRequestException);
  assert.throws(() => parseTicketSearchQuery(undefined), BadRequestException);
});

test("server-side ticket search returns only scoped, capped results and searches literal text", async () => {
  let sql = "";
  let values: unknown[] = [];
  const database = {
    query: async (statement: string, parameters: unknown[] = []) => {
      sql = statement;
      values = parameters;
      return { rows: [] };
    },
  } as unknown as DatabaseService;
  const repository = new TicketsRepository(database);

  await repository.searchForWorkspace(agent, "agent", "laptop_%");

  assert.match(sql, /t\.routed_team_id = ANY\(\$2::uuid\[\]\)/);
  assert.match(sql, /t\.primary_assignee_id = \$1/);
  assert.match(sql, /ticket_co_assignees/);
  assert.match(sql, /t\.requester_id = \$1/);
  assert.match(sql, /ticket_followers/);
  assert.match(sql, /t\.search_document @@ to_tsquery\('simple', \$4\)/);
  assert.match(sql, /ticket_number::text LIKE \$5 \|\| '%'/);
  assert.match(sql, /LIMIT 8/);
  assert.deepEqual(values, [agent.id, agent.teamIds, "agent", "laptop:*", null, "laptop\\_\\%%"]);
});

test("ticket search enforces the requested workspace before querying", async () => {
  let searchCalls = 0;
  const repository = {
    searchForWorkspace: async () => { searchCalls += 1; return []; },
  };
  const service = new TicketsService(repository as never, {} as never);

  assert.deepEqual(await service.search(agent, "agent", "keyboard"), []);
  assert.throws(() => service.search({ ...agent, permissions: ["tickets.view_own"] }, "agent", "keyboard"), ForbiddenException);
  assert.equal(searchCalls, 1);
});

test("bulk status input requires unique valid ticket IDs and a supported status", () => {
  const firstId = "11111111-1111-4111-8111-111111111111";
  const secondId = "22222222-2222-4222-8222-222222222222";
  assert.deepEqual(parseBulkUpdateTicketStatus({ workspace: "agent", ticketIds: [firstId, secondId], statusKey: "resolved" }), {
    workspace: "agent", ticketIds: [firstId, secondId], statusKey: "resolved",
  });
  assert.throws(() => parseBulkUpdateTicketStatus({ workspace: "agent", ticketIds: [firstId, firstId], statusKey: "resolved" }), BadRequestException);
  assert.throws(() => parseBulkUpdateTicketStatus({ workspace: "agent", ticketIds: [firstId], statusKey: "closed" }), BadRequestException);
  assert.throws(() => parseBulkUpdateTicketStatus({ workspace: "agent", ticketIds: [], statusKey: "resolved" }), BadRequestException);
  assert.throws(() => parseBulkUpdateTicketStatus({ workspace: "agent", ticketIds: Array(201).fill(firstId), statusKey: "resolved" }), BadRequestException);
});

test("bulk status updates report per-ticket results and enforce staff permissions", async () => {
  const firstId = "11111111-1111-4111-8111-111111111111";
  const secondId = "22222222-2222-4222-8222-222222222222";
  const calls: string[] = [];
  const repository = {
    updateStatus: async (_user: AuthUser, _input: unknown, ticketId: string) => {
      calls.push(ticketId);
      if (ticketId === secondId) throw new NotFoundException("That ticket is unavailable.");
      return { statusGroup: "resolved" };
    },
  };
  const service = new TicketsService(repository as never, {} as never);
  const result = await service.updateBulkStatus(agent, { workspace: "agent", ticketIds: [firstId, secondId], statusKey: "resolved" });
  assert.deepEqual(result, { updatedIds: [firstId], failedIds: [secondId] });
  assert.deepEqual(calls, [firstId, secondId]);
  await assert.rejects(service.updateBulkStatus({ ...agent, permissions: ["tickets.view_team"] }, {
    workspace: "agent", ticketIds: [firstId], statusKey: "resolved",
  }), ForbiddenException);
});

test("bulk priority updates validate values, report partial failures, and require edit access", async () => {
  const firstId = "11111111-1111-4111-8111-111111111111";
  const secondId = "22222222-2222-4222-8222-222222222222";
  assert.deepEqual(parseBulkUpdateTicket({ workspace: "agent", ticketIds: [firstId], action: "priority", priorityKey: "urgent" }), {
    workspace: "agent", ticketIds: [firstId], action: "priority", priorityKey: "urgent",
  });
  assert.deepEqual(parseBulkUpdateTicket({ workspace: "admin", ticketIds: [firstId], action: "assignment", teamId: firstId, primaryAssigneeId: null }), {
    workspace: "admin", ticketIds: [firstId], action: "assignment", teamId: firstId, primaryAssigneeId: null,
  });
  assert.throws(() => parseBulkUpdateTicket({ workspace: "agent", ticketIds: [firstId], action: "priority", priorityKey: "invalid" }), BadRequestException);
  const changed: string[] = [];
  const repository = { updatePriority: async (_user: AuthUser, _workspace: string, id: string) => { changed.push(id); if (id === secondId) throw new NotFoundException(); } };
  const service = new TicketsService(repository as never, {} as never);
  const result = await service.updateBulk(agent, { workspace: "agent", ticketIds: [firstId, secondId], action: "priority", priorityKey: "urgent" });
  assert.deepEqual(result, { updatedIds: [firstId], failedIds: [secondId] });
  await assert.rejects(service.updateBulk({ ...agent, permissions: ["tickets.view_team"] }, { workspace: "agent", ticketIds: [firstId], action: "priority", priorityKey: "urgent" }), ForbiddenException);
});
