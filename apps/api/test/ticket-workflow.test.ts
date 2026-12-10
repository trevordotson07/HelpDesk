import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.ts";
import { TicketsService } from "../src/tickets/tickets.service.ts";
import type { OrganizationFormsService } from "../src/forms/organization-forms.service.ts";
import { parseAddComment, parseReopenWorkspace, parseTicketFeedback, parseTicketId, parseUpdateTicketAssignment, parseUpdateTicketDetails, parseUpdateTicketFollowers, parseUpdateTicketStatus } from "../src/tickets/ticket.validation.ts";
import { TicketsRepository } from "../src/tickets/tickets.repository.ts";
import { AttachmentsService } from "../src/tickets/attachments.service.ts";
import type { DatabaseService } from "../src/database/database.service.ts";

const ticketId = "5e884898-da94-4e5e-ae99-3fdd2cbd5a12";
const teamId = "e4101925-cbc8-4661-b4c8-89e2a0147544";
const agentId = "4bb0216b-a6c5-44c0-aad0-70cc34b8b491";
const coAssigneeId = "6623fb2c-2fe7-4e28-8c4f-f0b01db5e00e";
const passthroughForms = {
  validateTicketFields: async (_categoryKey: string, fields: Record<string, string | number>) => fields,
} as unknown as OrganizationFormsService;

test("ticket id parser accepts UUIDs and rejects malformed ids", () => {
  assert.equal(parseTicketId(ticketId), ticketId);
  assert.throws(() => parseTicketId("HD-2841"));
  assert.throws(() => parseTicketId(""));
});

test("reply parser trims valid text and rejects empty or oversized text", () => {
  assert.deepEqual(parseAddComment({ workspace: "requester", body: "  Please see the attached detail.  " }), {
    workspace: "requester",
    body: "Please see the attached detail.",
    isInternal: false,
  });
  assert.throws(() => parseAddComment({ workspace: "requester", body: "  " }));
  assert.throws(() => parseAddComment({ workspace: "requester", body: "x".repeat(10_001) }));
  assert.throws(() => parseAddComment({ workspace: "requester", body: "reply", isInternal: "true" }));
});

test("ticket feedback parser accepts one rating and an optional bounded comment", () => {
  assert.deepEqual(parseTicketFeedback({ rating: 5, comment: "  Great help.  " }), { rating: 5, comment: "Great help." });
  assert.deepEqual(parseTicketFeedback({ rating: 1 }), { rating: 1, comment: null });
  for (const rating of [0, 6, 2.5, "5"]) assert.throws(() => parseTicketFeedback({ rating }));
  assert.throws(() => parseTicketFeedback({ rating: 4, comment: "x".repeat(1001) }));
});

test("reopen parser requires a supported workspace", () => {
  assert.equal(parseReopenWorkspace({ workspace: "requester" }), "requester");
  assert.throws(() => parseReopenWorkspace({ workspace: "owner" }));
});

test("assignment parser validates a team transfer and co-assignees", () => {
  assert.deepEqual(parseUpdateTicketAssignment({
    workspace: "agent",
    teamId,
    primaryAssigneeId: agentId,
    coAssigneeIds: [coAssigneeId],
    keepPreviousPrimaryAsCoAssignee: true,
  }), {
    workspace: "agent",
    teamId,
    primaryAssigneeId: agentId,
    coAssigneeIds: [coAssigneeId],
    keepPreviousPrimaryAsCoAssignee: true,
  });
  assert.throws(() => parseUpdateTicketAssignment({ workspace: "agent", primaryAssigneeId: null, coAssigneeIds: [] }));
  assert.throws(() => parseUpdateTicketAssignment({ workspace: "agent", teamId, primaryAssigneeId: agentId, coAssigneeIds: [agentId] }));
  assert.throws(() => parseUpdateTicketAssignment({ workspace: "agent", teamId, primaryAssigneeId: null, coAssigneeIds: [coAssigneeId, coAssigneeId] }));
});

test("ticket details parser normalizes fields and keeps the edit reason optional", () => {
  const input = {
    workspace: "agent",
    title: "  New docking station  ",
    description: "  The current unit disconnects.  ",
    categoryKey: "equipment_request",
    priorityKey: "high",
    customFields: { itemName: "Docking station", quantity: "2", businessReason: "Replace unreliable equipment" },
    reason: "  Requester confirmed the model number.  ",
  };
  assert.deepEqual(parseUpdateTicketDetails(input), {
    workspace: "agent",
    title: "New docking station",
    description: "The current unit disconnects.",
    categoryKey: "equipment_request",
    priorityKey: "high",
    customFields: { itemName: "Docking station", businessReason: "Replace unreliable equipment", quantity: "2" },
    reason: "Requester confirmed the model number.",
  });
  assert.equal(parseUpdateTicketDetails({ ...input, reason: "   " }).reason, undefined);
  assert.throws(() => parseUpdateTicketDetails({ ...input, reason: "x".repeat(501) }));
});

test("staff status parser allows workflow statuses but never direct closure", () => {
  assert.deepEqual(parseUpdateTicketStatus({ workspace: "agent", statusKey: "resolved" }), {
    workspace: "agent",
    statusKey: "resolved",
  });
  assert.throws(() => parseUpdateTicketStatus({ workspace: "admin", statusKey: "closed" }));
  assert.throws(() => parseUpdateTicketStatus({ workspace: "admin", statusKey: "sent" }));
});

test("follower parser accepts only unique accounts with a supported access level", () => {
  assert.deepEqual(parseUpdateTicketFollowers({
    workspace: "agent",
    followers: [{ userId: agentId, accessLevel: "view_only" }, { userId: coAssigneeId, accessLevel: "contributor" }],
  }), {
    workspace: "agent",
    followers: [{ userId: agentId, accessLevel: "view_only" }, { userId: coAssigneeId, accessLevel: "contributor" }],
  });
  assert.throws(() => parseUpdateTicketFollowers({ workspace: "agent", followers: [{ userId: agentId, accessLevel: "admin" }] }));
  assert.throws(() => parseUpdateTicketFollowers({ workspace: "agent", followers: [{ userId: agentId, accessLevel: "view_only" }, { userId: agentId, accessLevel: "contributor" }] }));
  assert.throws(() => parseUpdateTicketFollowers({ workspace: "agent", followers: Array.from({ length: 51 }, (_, index) => ({
    userId: `00000000-0000-4000-8000-${index.toString().padStart(12, "0")}`,
    accessLevel: "view_only",
  })) }));
});

test("agent edits update ticket fields and write an internal activity reason", async () => {
  const user: AuthUser = {
    id: "agent-id",
    email: "agent@example.test",
    displayName: "Agent",
    roles: ["agent"],
    teamIds: [teamId],
  };
  const input = parseUpdateTicketDetails({
    workspace: "agent",
    title: "Replacement docking station",
    description: "The original station disconnects during meetings.",
    categoryKey: "equipment_request",
    priorityKey: "high",
    customFields: { itemName: "Docking station", quantity: 2, businessReason: "Replace unreliable equipment" },
    reason: "Requester confirmed the model and quantity.",
  });
  const activityWrites: Array<{ sql: string; values: unknown[] }> = [];
  const mutations: string[] = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      if (sql.includes("SELECT t.id, t.title, t.description")) {
        return { rows: [{
          id: ticketId,
          title: "Docking station",
          description: "The old station disconnects.",
          category_key: "equipment_request",
          priority_key: "normal",
          custom_fields: { itemName: "Docking station", quantity: 1, businessReason: "Replace unreliable equipment" },
          state_group: "active",
        }] };
      }
      if (sql.includes("FROM ticket_categories")) return { rows: [{ id: "category-id", key: "equipment_request", name: "Equipment request" }] };
      if (sql.includes("FROM ticket_priorities")) return { rows: [{ id: "priority-id", key: "high", name: "High" }] };
      if (sql.includes("INSERT INTO ticket_activity")) activityWrites.push({ sql, values });
      if (sql.includes("UPDATE tickets")) mutations.push(sql);
      return { rows: [] };
    },
  };
  const updatedRow = {
    id: ticketId,
    ticket_number: "2841",
    title: input.title,
    description: input.description,
    requester_id: "requester-id",
    requester_name: "Requester",
    category_key: input.categoryKey,
    category_name: "Equipment request",
    priority_key: input.priorityKey,
    priority_name: "High",
    status_key: "in_progress",
    status_name: "In progress",
    status_group: "active",
    team_key: "it-support",
    team_id: teamId,
    team_name: "IT Support",
    assignee_id: "agent-id",
    assignee_name: "Agent",
    is_primary_assignee: true,
    is_following: false,
    is_co_assignee: false,
    custom_fields: input.customFields,
    created_at: new Date("2026-12-01T12:00:00.000Z"),
    updated_at: new Date("2026-12-03T12:00:00.000Z"),
  };
  const database = {
    transaction: async <T>(callback: (transactionClient: typeof client) => Promise<T>) => callback(client),
    query: async (sql: string) => sql.includes("ticket_number::text") ? { rows: [updatedRow] } : { rows: [] },
  } as unknown as DatabaseService;
  const repository = new TicketsRepository(database);

  const updated = await repository.updateDetails(user, input, ticketId);
  assert.equal(updated.title, "Replacement docking station");
  assert.equal(updated.priorityKey, "high");
  assert.equal(mutations.length, 1);
  assert.equal(activityWrites.length, 1);
  assert.match(activityWrites[0]!.sql, /ticket_details_changed/);
  assert.equal(activityWrites[0]!.values[3], "Requester confirmed the model and quantity.");
  assert.match(activityWrites[0]!.sql, /visible_to_requester\)\s*VALUES[\s\S]*false/);
});

test("staff status changes start the matching resolve and cancel timers", async () => {
  const user: AuthUser = {
    id: "agent-id",
    email: "agent@example.test",
    displayName: "Agent",
    roles: ["agent"],
    teamIds: [teamId],
  };

  for (const target of [
    { key: "resolved", name: "Resolved", group: "resolved" },
    { key: "cancelled", name: "Cancelled", group: "cancelled" },
  ]) {
    const updateArgs: unknown[][] = [];
    const activityWrites: Array<{ sql: string; values: unknown[] }> = [];
    const client = {
      query: async (sql: string, values: unknown[] = []) => {
        if (sql.includes("SELECT t.id, status.key AS status_key")) return { rows: [{ id: ticketId, status_key: "new", state_group: "new" }] };
        if (sql.includes("FROM ticket_statuses")) return { rows: [{ id: "status-id", key: target.key, state_group: target.group }] };
        if (sql.includes("UPDATE tickets")) updateArgs.push(values);
        if (sql.includes("INSERT INTO ticket_activity")) activityWrites.push({ sql, values });
        return { rows: [] };
      },
    };
    const updatedRow = {
      id: ticketId,
      ticket_number: "2841",
      title: "Replacement docking station",
      description: "The current station disconnects.",
      requester_id: "requester-id",
      requester_name: "Requester",
      category_key: "equipment_request",
      category_name: "Equipment request",
      priority_key: "normal",
      priority_name: "Normal",
      status_key: target.key,
      status_name: target.name,
      status_group: target.group,
      team_key: "it-support",
      team_id: teamId,
      team_name: "IT Support",
      assignee_id: "agent-id",
      assignee_name: "Agent",
      is_primary_assignee: true,
      is_following: false,
      is_co_assignee: false,
      custom_fields: {},
      created_at: new Date("2026-12-01T12:00:00.000Z"),
      updated_at: new Date("2026-12-03T12:00:00.000Z"),
    };
    const database = {
      transaction: async <T>(callback: (transactionClient: typeof client) => Promise<T>) => callback(client),
      query: async (sql: string) => sql.includes("ticket_number::text") ? { rows: [updatedRow] } : { rows: [] },
    } as unknown as DatabaseService;
    const repository = new TicketsRepository(database);
    const updated = await repository.updateStatus(user, {
      workspace: "agent",
      statusKey: target.key as "resolved" | "cancelled",
    }, ticketId);

    assert.equal(updated.statusGroup, target.group);
    assert.equal(updateArgs.length, 1);
    assert.equal(updateArgs[0]![2], target.group);
    assert.match(activityWrites[0]!.sql, /ticket_status_changed/);
    assert.deepEqual(JSON.parse(String(activityWrites[0]!.values[2])), { from: "new", to: target.key });
  }
});

test("requester ticket history filters private events and returns events in time order", async () => {
  const user: AuthUser = {
    id: "requester-id",
    email: "requester@example.test",
    displayName: "Requester",
    roles: ["requester"],
    teamIds: [],
  };
  let activitySql = "";
  let activityValues: unknown[] = [];
  const ticketRow = {
    id: ticketId,
    ticket_number: "2841",
    title: "Replacement docking station",
    description: "The current station disconnects.",
    requester_id: "ticket-owner-id",
    requester_name: "Ticket owner",
    category_key: "equipment_request",
    category_name: "Equipment request",
    priority_key: "normal",
    priority_name: "Normal",
    status_key: "new",
    status_name: "New",
    status_group: "new",
    team_key: "it-support",
    team_id: teamId,
    team_name: "IT Support",
    assignee_id: null,
    assignee_name: null,
    is_primary_assignee: false,
    is_following: true,
    is_co_assignee: false,
    custom_fields: {},
    created_at: new Date("2026-12-01T12:00:00.000Z"),
    updated_at: new Date("2026-12-03T12:00:00.000Z"),
  };
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      if (sql.includes("ticket_number::text")) return { rows: [ticketRow] };
      if (sql.includes("FROM ticket_activity activity")) {
        activitySql = sql;
        activityValues = values;
        return { rows: [{
          id: "event-1",
          actor_name: "Agent",
          event_key: "ticket_status_changed",
          details: { from: "new", to: "in_progress" },
          reason: null,
          created_at: new Date("2026-12-03T12:00:00.000Z"),
        }] };
      }
      if (sql.includes("FROM ticket_followers follower")) return { rows: [{ user_id: user.id, display_name: user.displayName, access_level: "view_only" }] };
      return { rows: [] };
    },
  } as unknown as DatabaseService;
  const repository = new TicketsRepository(database);

  const detail = await repository.getForWorkspace(user, "requester", ticketId);

  assert.match(activitySql, /activity\.visible_to_requester = true/);
  assert.match(activitySql, /ORDER BY activity\.created_at ASC, activity\.id ASC/);
  assert.equal(activityValues[1], "requester");
  assert.equal(detail.activity.length, 1);
  assert.equal(detail.activity[0]?.actorName, "Agent");
  assert.deepEqual(detail.followers, [{ userId: user.id, displayName: user.displayName, accessLevel: "view_only" }]);
  assert.equal(detail.viewerFollowerAccessLevel, "view_only");
});

test("staff can add followers, change access, and remove followers with a public audit event", async () => {
  const user: AuthUser = {
    id: agentId,
    email: "agent@example.test",
    displayName: "Agent",
    roles: ["agent"],
    teamIds: [teamId],
  };
  const input = parseUpdateTicketFollowers({
    workspace: "agent",
    followers: [
      { userId: coAssigneeId, accessLevel: "contributor" },
      { userId: teamId, accessLevel: "view_only" },
    ],
  });
  const currentRows = new Map([
    [coAssigneeId, { user_id: coAssigneeId, display_name: "Sam Rivera", access_level: "view_only" as const }],
    [agentId, { user_id: agentId, display_name: "Taylor Kim", access_level: "view_only" as const }],
  ]);
  const eligible = [
    { id: coAssigneeId, display_name: "Sam Rivera" },
    { id: teamId, display_name: "Morgan Ellis" },
  ];
  const mutationSql: string[] = [];
  const activityWrites: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      if (sql.includes("SELECT t.id, t.requester_id")) return { rows: [{ id: ticketId, requester_id: "requester-id" }] };
      if (sql.includes("SELECT user_record.id, user_record.display_name") && sql.includes("ANY($1::uuid[])")) return { rows: eligible };
      if (sql.includes("FROM ticket_followers follower")) return { rows: [...currentRows.values()] };
      if (sql.includes("UPDATE ticket_followers")) {
        mutationSql.push(sql);
        const follower = currentRows.get(String(values[1]));
        if (follower) currentRows.set(follower.user_id, { ...follower, access_level: String(values[2]) as "view_only" | "contributor" });
      }
      if (sql.includes("INSERT INTO ticket_followers")) {
        mutationSql.push(sql);
        const name = eligible.find((person) => person.id === values[1])?.display_name ?? "Requester";
        currentRows.set(String(values[1]), { user_id: String(values[1]), display_name: name, access_level: String(values[2]) as "view_only" | "contributor" });
      }
      if (sql.includes("DELETE FROM ticket_followers")) {
        mutationSql.push(sql);
        for (const removedId of values[1] as string[]) currentRows.delete(removedId);
      }
      if (sql.includes("INSERT INTO ticket_activity")) activityWrites.push({ sql, values });
      return { rows: [] };
    },
  };
  const ticketRow = {
    id: ticketId,
    ticket_number: "2841",
    title: "Replacement docking station",
    description: "The current station disconnects.",
    requester_id: "requester-id",
    requester_name: "Requester",
    category_key: "equipment_request",
    category_name: "Equipment request",
    priority_key: "normal",
    priority_name: "Normal",
    status_key: "new",
    status_name: "New",
    status_group: "new",
    team_key: "it-support",
    team_id: teamId,
    team_name: "IT Support",
    assignee_id: agentId,
    assignee_name: "Agent",
    is_primary_assignee: true,
    is_following: false,
    is_co_assignee: false,
    custom_fields: {},
    created_at: new Date("2026-12-01T12:00:00.000Z"),
    updated_at: new Date("2026-12-03T12:00:00.000Z"),
  };
  const database = {
    transaction: async <T>(callback: (transactionClient: typeof client) => Promise<T>) => callback(client),
    query: async (sql: string) => {
      if (sql.includes("ticket_number::text")) return { rows: [ticketRow] };
      if (sql.includes("FROM ticket_followers follower")) return { rows: [...currentRows.values()] };
      return { rows: [] };
    },
  } as unknown as DatabaseService;
  const repository = new TicketsRepository(database);

  const updated = await repository.updateFollowers(user, input, ticketId);

  assert.deepEqual(updated.followers, [
    { userId: coAssigneeId, displayName: "Sam Rivera", accessLevel: "contributor" },
    { userId: teamId, displayName: "Morgan Ellis", accessLevel: "view_only" },
  ]);
  assert.equal(mutationSql.filter((sql) => sql.includes("UPDATE ticket_followers")).length, 1);
  assert.equal(mutationSql.filter((sql) => sql.includes("INSERT INTO ticket_followers")).length, 1);
  assert.equal(mutationSql.filter((sql) => sql.includes("DELETE FROM ticket_followers")).length, 1);
  assert.match(activityWrites[0]!.sql, /ticket_followers_changed/);
  assert.match(activityWrites[0]!.sql, /visible_to_requester\)\s*VALUES[\s\S]*true/);
  const details = JSON.parse(String(activityWrites[0]!.values[2])) as { added: string[]; removed: string[]; accessChanged: Array<{ displayName: string; from: string; to: string }> };
  assert.deepEqual(details.added, ["Morgan Ellis"]);
  assert.deepEqual(details.removed, ["Taylor Kim"]);
  assert.deepEqual(details.accessChanged, [{ displayName: "Sam Rivera", from: "view_only", to: "contributor" }]);
});

test("follower picker is limited to staff who can access the ticket and active requester accounts", async () => {
  const user: AuthUser = {
    id: agentId,
    email: "agent@example.test",
    displayName: "Agent",
    roles: ["agent"],
    teamIds: [teamId],
  };
  const queries: Array<{ sql: string; values: unknown[] }> = [];
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      queries.push({ sql, values });
      if (sql.includes("SELECT t.id")) return { rows: [{ id: ticketId }] };
      return { rows: [{ id: coAssigneeId, display_name: "Sam Rivera" }] };
    },
  } as unknown as DatabaseService;
  const repository = new TicketsRepository(database);

  const options = await repository.followerOptionsForWorkspace(user, "agent", ticketId);

  assert.deepEqual(options.requesters, [{ id: coAssigneeId, displayName: "Sam Rivera" }]);
  assert.match(queries[0]!.sql, /routed_team_id = ANY\(\$3::uuid\[\]\)/);
  assert.match(queries[0]!.sql, /EXISTS \(SELECT 1 FROM ticket_co_assignees/);
  assert.deepEqual(queries[0]!.values, [ticketId, user.id, user.teamIds, "agent"]);
  assert.match(queries[1]!.sql, /role_record\.key = 'requester'/);
  assert.match(queries[1]!.sql, /user_record\.is_active = true/);
  assert.match(queries[1]!.sql, /LIMIT 500/);
});

test("view-only followers cannot reply or attach while contributors can do both", async () => {
  const follower: AuthUser = {
    id: coAssigneeId,
    email: "follower@example.test",
    displayName: "Follower",
    roles: ["requester"],
    teamIds: [],
  };
  const commentInput = parseAddComment({ workspace: "requester", body: "I can provide the device details." });
  let canContribute = false;
  const writes: string[] = [];
  const client = {
    query: async (sql: string) => {
      if (sql.includes("INSERT INTO ticket_comments") || sql.includes("INSERT INTO ticket_attachments")) writes.push(sql);
      if (sql.includes("FROM tickets t") && sql.includes("status.state_group NOT IN")) {
        assert.match(sql, /tf\.access_level = 'contributor'/);
        return { rows: canContribute ? [{ id: ticketId }] : [] };
      }
      if (sql.includes("INSERT INTO ticket_comments")) return { rows: [{ id: "comment-id", created_at: new Date("2026-12-03T12:00:00.000Z") }] };
      if (sql.includes("INSERT INTO ticket_attachments")) return { rows: [{
        id: "attachment-id",
        comment_id: null,
        original_name: "device.png",
        content_type: "image/png",
        size_bytes: "12",
        created_at: new Date("2026-12-03T12:00:00.000Z"),
      }] };
      return { rows: [] };
    },
  };
  const database = {
    transaction: async <T>(callback: (transactionClient: typeof client) => Promise<T>) => callback(client),
  } as unknown as DatabaseService;
  const repository = new TicketsRepository(database);

  await assert.rejects(repository.addComment(follower, commentInput, ticketId), NotFoundException);
  await assert.rejects(repository.saveAttachments(follower, "requester", ticketId, null, [{
    storageKey: "attachment-storage-key",
    originalName: "device.png",
    contentType: "image/png",
    sizeBytes: 12,
    commentId: null,
  }]), NotFoundException);
  assert.equal(writes.length, 0);

  canContribute = true;
  const comment = await repository.addComment(follower, commentInput, ticketId);
  const attachments = await repository.saveAttachments(follower, "requester", ticketId, null, [{
    storageKey: "attachment-storage-key",
    originalName: "device.png",
    contentType: "image/png",
    sizeBytes: 12,
    commentId: null,
  }]);
  assert.equal(comment.body, "I can provide the device details.");
  assert.equal(attachments[0]?.originalName, "device.png");
  assert.equal(writes.length, 2);
});

test("requesters cannot add internal notes", async () => {
  let repositoryCalled = false;
  const repository = {
    addComment: () => { repositoryCalled = true; },
  } as unknown as TicketsRepository;
  const service = new TicketsService(repository, passthroughForms);
  const user: AuthUser = { id: "requester-id", email: "requester@example.test", displayName: "Requester", roles: ["requester"], teamIds: [] };

  await assert.rejects(service.addComment(user, {
    workspace: "requester",
    body: "private text",
    isInternal: true,
  }, ticketId), ForbiddenException);
  assert.equal(repositoryCalled, false);
});

test("requester workspace enforces follower access even when an account has agent reply permissions", async () => {
  const mixedRoleFollower: AuthUser = {
    id: "mixed-role-follower-id",
    email: "mixed-follower@example.test",
    displayName: "Mixed Role Follower",
    roles: ["requester", "agent"],
    teamIds: [teamId],
  };
  let repositoryCalled = false;
  const repository = {
    isContributorFollower: async () => false,
    canWriteInRequesterWorkspace: async () => false,
    addComment: async () => { repositoryCalled = true; return {} as never; },
  } as unknown as TicketsRepository;
  const service = new TicketsService(repository, passthroughForms);

  await assert.rejects(service.addComment(mixedRoleFollower, {
    workspace: "requester",
    body: "I should not be able to reply as a View-Only follower.",
    isInternal: false,
  }, ticketId), ForbiddenException);
  assert.equal(repositoryCalled, false);
});

test("requester workspace allows a Contributor follower to reply", async () => {
  const contributor: AuthUser = {
    id: "contributor-id",
    email: "contributor@example.test",
    displayName: "Contributor",
    roles: ["requester"],
    teamIds: [],
  };
  const repository = {
    isContributorFollower: async () => true,
    canWriteInRequesterWorkspace: async () => true,
    addComment: async (_user: AuthUser, input: { body: string }) => ({
      id: "comment-id",
      authorId: contributor.id,
      authorName: contributor.displayName,
      body: input.body,
      isInternal: false,
      createdAt: "2026-12-03T12:00:00.000Z",
    }),
  } as unknown as TicketsRepository;
  const service = new TicketsService(repository, passthroughForms);

  const comment = await service.addComment(contributor, {
    workspace: "requester",
    body: "I can contribute in this ticket.",
    isInternal: false,
  }, ticketId);
  assert.equal(comment.body, "I can contribute in this ticket.");
});

test("requesters cannot manage ticket followers", () => {
  let repositoryCalled = false;
  const repository = {
    followerOptionsForWorkspace: () => { repositoryCalled = true; },
    updateFollowers: () => { repositoryCalled = true; },
  } as unknown as TicketsRepository;
  const service = new TicketsService(repository, passthroughForms);
  const requester: AuthUser = { id: "requester-id", email: "requester@example.test", displayName: "Requester", roles: ["requester"], teamIds: [] };
  const input = parseUpdateTicketFollowers({ workspace: "requester", followers: [] });

  assert.throws(() => service.updateFollowers(requester, input, ticketId), ForbiddenException);
  assert.throws(() => service.followerOptions(requester, "requester", ticketId), ForbiddenException);
  assert.equal(repositoryCalled, false);
});

test("ticket detail access requires the selected workspace role", () => {
  let repositoryCalled = false;
  const repository = {
    getForWorkspace: async () => { repositoryCalled = true; return {} as never; },
  } as unknown as TicketsRepository;
  const service = new TicketsService(repository, passthroughForms);
  const requester: AuthUser = { id: "requester-id", email: "requester@example.test", displayName: "Requester", roles: ["requester"], teamIds: [] };

  assert.throws(() => service.get(requester, "agent", ticketId), ForbiddenException);
  assert.equal(repositoryCalled, false);
});

test("requesters cannot manage assignment or claim from the wrong workspace", async () => {
  let repositoryCalled = false;
  const repository = {
    assignmentOptionsForWorkspace: async () => { repositoryCalled = true; return { teams: [], agents: [] }; },
    claim: async () => { repositoryCalled = true; return {} as never; },
    updateAssignment: async () => { repositoryCalled = true; return {} as never; },
    updateDetails: async () => { repositoryCalled = true; return {} as never; },
    updateStatus: async () => { repositoryCalled = true; return {} as never; },
  } as unknown as TicketsRepository;
  const service = new TicketsService(repository, passthroughForms);
  const requester: AuthUser = { id: "requester-id", email: "requester@example.test", displayName: "Requester", roles: ["requester"], teamIds: [] };
  const admin: AuthUser = { id: "admin-id", email: "admin@example.test", displayName: "Admin", roles: ["admin"], teamIds: [] };

  assert.throws(() => service.assignmentOptions(requester, "requester", ticketId), ForbiddenException);
  assert.throws(() => service.updateAssignment(requester, {
    workspace: "requester",
    teamId,
    primaryAssigneeId: null,
    coAssigneeIds: [],
    keepPreviousPrimaryAsCoAssignee: false,
  }, ticketId), ForbiddenException);
  assert.throws(() => service.claim(admin, "admin", ticketId), ForbiddenException);
  assert.throws(() => service.updateDetails(requester, {
    workspace: "requester",
    title: "Updated title",
    description: "Updated description",
    categoryKey: "report_issue",
    priorityKey: "normal",
    customFields: {},
  }, ticketId), ForbiddenException);
  await assert.rejects(service.updateStatus(requester, { workspace: "requester", statusKey: "resolved" }, ticketId), ForbiddenException);
  assert.equal(repositoryCalled, false);
});

test("attachment uploads and downloads require the selected workspace role", async () => {
  let repositoryCalled = false;
  const repository = {
    saveAttachments: async () => { repositoryCalled = true; return []; },
    findAttachmentForWorkspace: async () => { repositoryCalled = true; throw new Error("unexpected repository call"); },
  } as unknown as TicketsRepository;
  const service = new AttachmentsService(repository);
  const requester: AuthUser = { id: "requester-id", email: "requester@example.test", displayName: "Requester", roles: ["requester"], teamIds: [] };

  await assert.rejects(
    service.upload(requester, "admin", ticketId, null, [{ path: "/tmp/unread", originalname: "file.txt", mimetype: "text/plain", size: 1 }]),
    ForbiddenException,
  );
  await assert.rejects(service.download(requester, "admin", ticketId, ticketId), ForbiddenException);
  assert.equal(repositoryCalled, false);
});

test("requester workspace blocks attachment uploads by mixed-role View-Only followers", async () => {
  const follower: AuthUser = {
    id: "mixed-role-view-only-id",
    email: "view-only@example.test",
    displayName: "View-Only Agent Follower",
    roles: ["requester", "agent"],
    teamIds: [teamId],
  };
  let repositoryCalled = false;
  const repository = {
    isContributorFollower: async () => false,
    canWriteInRequesterWorkspace: async () => false,
    saveAttachments: async () => { repositoryCalled = true; return []; },
  } as unknown as TicketsRepository;
  const service = new AttachmentsService(repository);

  await assert.rejects(service.upload(follower, "requester", ticketId, null, [{
    path: "/tmp/unread",
    originalname: "file.txt",
    mimetype: "text/plain",
    size: 1,
  }]), ForbiddenException);
  assert.equal(repositoryCalled, false);
});

function makeRepositoryForStatus(stateGroup: string, closedAt: Date | null): { repository: TicketsRepository; mutations: string[] } {
  const mutations: string[] = [];
  const requester: AuthUser = {
    id: "requester-id",
    email: "requester@example.test",
    displayName: "Requester",
    roles: ["requester"],
    teamIds: [],
  };
  const row = {
    id: ticketId,
    ticket_number: "2841",
    title: "Replacement monitor",
    description: "A monitor is needed for the new workstation.",
    requester_id: requester.id,
    requester_name: requester.displayName,
    category_key: "equipment_request",
    category_name: "Equipment request",
    priority_key: "normal",
    priority_name: "Normal",
    status_key: "in_progress",
    status_name: "In progress",
    status_group: "active",
    team_key: "it-support",
    team_name: "IT Support",
    assignee_name: null,
    is_following: false,
    is_co_assignee: false,
    custom_fields: {},
    created_at: new Date("2026-12-01T12:00:00.000Z"),
    updated_at: new Date("2026-12-01T12:00:00.000Z"),
  };
  const client = {
    query: async (sql: string) => {
      if (sql.includes("SELECT t.id, status.state_group, t.closed_at")) {
        return { rows: [{ id: ticketId, state_group: stateGroup, closed_at: closedAt }] };
      }
      if (sql.includes("FROM equipment_requests")) return { rows: [] };
      if (sql.includes("SELECT id FROM ticket_statuses")) return { rows: [{ id: "active-status-id" }] };
      mutations.push(sql);
      return { rows: [] };
    },
  };
  const database = {
    transaction: async <T>(callback: (transactionClient: typeof client) => Promise<T>) => callback(client),
    query: async (sql: string) => sql.includes("FROM ticket_comments") || sql.includes("FROM equipment_requests") ? { rows: [] } : { rows: [row] },
  } as unknown as DatabaseService;
  return { repository: new TicketsRepository(database), mutations };
}

test("requesters can reopen unresolved resolved tickets but not closed tickets", async () => {
  const requester: AuthUser = {
    id: "requester-id",
    email: "requester@example.test",
    displayName: "Requester",
    roles: ["requester"],
    teamIds: [],
  };
  const openCase = makeRepositoryForStatus("resolved", null);
  const reopened = await openCase.repository.reopen(requester, "requester", ticketId);
  assert.equal(reopened.statusGroup, "active");
  assert.equal(openCase.mutations.filter((query) => query.includes("UPDATE tickets")).length, 1);

  const closedCase = makeRepositoryForStatus("closed", new Date("2026-12-02T12:00:00.000Z"));
  await assert.rejects(closedCase.repository.reopen(requester, "requester", ticketId), /can no longer be reopened/i);
  assert.equal(closedCase.mutations.length, 0);
});
