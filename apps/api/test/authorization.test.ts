import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.js";
import { TicketsService } from "../src/tickets/tickets.service.js";

const teamReader: AuthUser = {
  id: "reader-id",
  email: "reader@example.test",
  displayName: "Team Reader",
  roles: ["team_reader"],
  permissions: ["tickets.view_team"],
  teamIds: ["team-id"],
};

test("custom role permissions block ticket actions at the API service boundary", async () => {
  let commentCalls = 0;
  let claimCalls = 0;
  const repository = {
    isContributorFollower: async () => false,
    addComment: async () => { commentCalls += 1; return {}; },
    claim: async () => { claimCalls += 1; return {}; },
  };
  const service = new TicketsService(repository as never, {} as never);

  await assert.rejects(service.addComment(teamReader, { workspace: "agent", body: "Hello", isInternal: false }, "ticket-id"), ForbiddenException);
  assert.throws(() => service.claim(teamReader, "agent", "ticket-id"), ForbiddenException);
  assert.equal(commentCalls, 0);
  assert.equal(claimCalls, 0);
});

test("a Contributor follower can reply even when their role does not include the general reply permission", async () => {
  let contributorCheckCalls = 0;
  let commentCalls = 0;
  const repository = {
    isContributorFollower: async () => { contributorCheckCalls += 1; return true; },
    canWriteInRequesterWorkspace: async () => true,
    addComment: async () => { commentCalls += 1; return { id: "comment-id" }; },
  };
  const service = new TicketsService(repository as never, {} as never);
  const follower: AuthUser = { ...teamReader, permissions: ["tickets.view_own"] };

  const result = await service.addComment(follower, { workspace: "requester", body: "More context", isInternal: false }, "ticket-id");
  assert.equal(result.id, "comment-id");
  assert.equal(contributorCheckCalls, 1);
  assert.equal(commentCalls, 1);
});
