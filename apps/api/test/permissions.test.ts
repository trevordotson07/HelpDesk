import assert from "node:assert/strict";
import test from "node:test";
import type { AuthUser } from "../src/auth/auth.types.js";
import { canUseWorkspace, hasPermission } from "../src/auth/permissions.js";

const base: AuthUser = {
  id: "user-id",
  email: "person@example.test",
  displayName: "Person",
  roles: [],
  permissions: ["tickets.view_team", "tickets.reply"],
  teamIds: ["team-id"],
};

test("custom permission grants are explicit and can open only their matching workspace", () => {
  assert.equal(canUseWorkspace(base, "agent"), true);
  assert.equal(canUseWorkspace(base, "requester"), false);
  assert.equal(canUseWorkspace(base, "admin"), false);
  assert.equal(hasPermission(base, "tickets.reply"), true);
  assert.equal(hasPermission(base, "tickets.edit"), false);
  assert.equal(hasPermission(base, "admin.people"), false);
});

test("built-in role permissions remain available while older unit fixtures omit the permission list", () => {
  const requester = { ...base, roles: ["requester"], permissions: undefined };
  assert.equal(canUseWorkspace(requester, "requester"), true);
  assert.equal(hasPermission(requester, "tickets.create"), true);
  assert.equal(hasPermission(requester, "admin.roles"), false);
});
