import assert from "node:assert/strict";
import test from "node:test";
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.ts";
import type { DatabaseService } from "../src/database/database.service.ts";
import { TicketsRepository } from "../src/tickets/tickets.repository.ts";
import { TicketsService } from "../src/tickets/tickets.service.ts";

const ticketId = "5e884898-da94-4e5e-ae99-3fdd2cbd5a12";
const teamId = "e4101925-cbc8-4661-b4c8-89e2a0147544";
const feedback = { rating: 5, comment: "Quick and helpful.", createdAt: "2026-12-03T13:00:00.000Z" };

const requester: AuthUser = {
  id: "requester-id",
  email: "requester@example.test",
  displayName: "Rae Requester",
  roles: ["requester"],
  permissions: ["tickets.create", "tickets.view_own"],
  teamIds: [],
};

test("feedback submission requires requester access and organization opt-in", async () => {
  let repositoryCalls = 0;
  const repository = { submitFeedback: async () => { repositoryCalls += 1; return feedback; } };
  const settings = { get: async () => ({ satisfaction: { enabled: false } }) };
  const service = new TicketsService(repository as never, {} as never, undefined, settings as never);

  await assert.rejects(service.submitFeedback({ ...requester, roles: ["agent"], permissions: ["tickets.view_team"] }, ticketId, { rating: 5, comment: null }), ForbiddenException);
  await assert.rejects(service.submitFeedback(requester, ticketId, { rating: 5, comment: null }), BadRequestException);
  assert.equal(repositoryCalls, 0);

  settings.get = async () => ({ satisfaction: { enabled: true } });
  assert.deepEqual(await service.submitFeedback(requester, ticketId, { rating: 5, comment: null }), feedback);
  assert.equal(repositoryCalls, 1);
});

test("repository accepts feedback only for the requester after closure and enforces one rating", async () => {
  let owner = true;
  let state = "closed";
  let alreadySubmitted = false;
  const database = {
    query: async (sql: string) => {
      if (sql.includes("SELECT status.state_group")) return { rows: owner ? [{ status_group: state }] : [] };
      if (sql.includes("INSERT INTO ticket_satisfaction_feedback")) return { rows: alreadySubmitted ? [] : [{ rating: 5, comment: null, created_at: new Date(feedback.createdAt) }] };
      return { rows: [] };
    },
  } as unknown as DatabaseService;
  const repository = new TicketsRepository(database);

  assert.deepEqual(await repository.submitFeedback(requester, ticketId, { rating: 5, comment: null }), {
    rating: 5,
    comment: null,
    createdAt: feedback.createdAt,
  });
  alreadySubmitted = true;
  await assert.rejects(repository.submitFeedback(requester, ticketId, { rating: 4, comment: null }), ConflictException);
  alreadySubmitted = false;
  state = "resolved";
  await assert.rejects(repository.submitFeedback(requester, ticketId, { rating: 4, comment: null }), BadRequestException);
  owner = false;
  state = "closed";
  await assert.rejects(repository.submitFeedback(requester, ticketId, { rating: 4, comment: null }), NotFoundException);
});

test("ticket detail exposes feedback only to admins and assigned agents", async () => {
  const baseTicketRow = {
    id: ticketId,
    ticket_number: "2841",
    title: "Replacement docking station",
    description: "The current station disconnects.",
    requester_id: requester.id,
    requester_name: requester.displayName,
    category_key: "equipment_request",
    category_name: "Equipment request",
    priority_key: "normal",
    priority_name: "Normal",
    status_key: "closed",
    status_name: "Closed",
    status_group: "closed",
    team_key: "it-support",
    team_id: teamId,
    team_name: "IT Support",
    assignee_id: "agent-id",
    assignee_name: "Assigned Agent",
    is_primary_assignee: false,
    is_following: false,
    is_co_assignee: false,
    custom_fields: {},
    created_at: new Date(feedback.createdAt),
    updated_at: new Date(feedback.createdAt),
  };
  let assigned = false;
  let feedbackQueries = 0;
  const database = {
    query: async (sql: string) => {
      if (sql.includes("SELECT\n        t.id,")) return { rows: [{ ...baseTicketRow, is_primary_assignee: assigned }] };
      if (sql.includes("SELECT EXISTS (SELECT 1 FROM ticket_satisfaction_feedback")) return { rows: [{ submitted: true }] };
      if (sql.includes("SELECT rating, comment, created_at")) {
        feedbackQueries += 1;
        return { rows: [{ rating: 5, comment: feedback.comment, created_at: new Date(feedback.createdAt) }] };
      }
      return { rows: [] };
    },
  } as unknown as DatabaseService;
  const repository = new TicketsRepository(database);
  const teamAgent: AuthUser = { ...requester, id: "team-agent", roles: ["agent"], permissions: ["tickets.view_team"], teamIds: [teamId] };

  const unassignedView = await repository.getForWorkspace(teamAgent, "agent", ticketId);
  assert.equal(unassignedView.satisfactionFeedback, null);
  assert.equal(feedbackQueries, 0);

  assigned = true;
  const assignedView = await repository.getForWorkspace(teamAgent, "agent", ticketId);
  assert.equal(assignedView.satisfactionFeedback?.rating, 5);
  assert.equal(feedbackQueries, 1);

  assigned = false;
  const requesterView = await repository.getForWorkspace(requester, "requester", ticketId);
  assert.equal(requesterView.feedbackSubmitted, true);
  assert.equal(requesterView.satisfactionFeedback, null);
  assert.equal(feedbackQueries, 1);

  const admin = { ...teamAgent, id: "admin-id", roles: ["admin"], permissions: ["admin.settings"], teamIds: [] };
  const adminView = await repository.getForWorkspace(admin, "admin", ticketId);
  assert.equal(adminView.satisfactionFeedback?.rating, 5);
  assert.equal(feedbackQueries, 2);
});
