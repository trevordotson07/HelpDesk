import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import { MODULE_METADATA } from "@nestjs/common/constants";
import { TicketsModule } from "../src/tickets/tickets.module.js";
import { AutomationController } from "../src/tickets/automation.controller.js";
import { InboundMailController } from "../src/tickets/inbound-mail.controller.js";
import { EquipmentController } from "../src/tickets/equipment.controller.js";
import { UserNotificationsController } from "../src/tickets/user-notifications.controller.js";
import { TicketsController } from "../src/tickets/tickets.controller.js";
import { TeamsNotificationsController } from "../src/tickets/teams-notifications.controller.js";

test("new ticket feature controllers are exposed by the ticket module", () => {
  const controllers = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, TicketsModule) as unknown[];
  for (const controller of [AutomationController, InboundMailController, EquipmentController, UserNotificationsController, TeamsNotificationsController]) {
    assert.ok(controllers.includes(controller), `${controller.name} must be registered`);
  }
  assert.ok(controllers.includes(TicketsController), "TicketsController must be registered");
});
