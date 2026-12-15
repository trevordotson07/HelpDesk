import { UserNotificationsController } from "./user-notifications.controller.js";
import { InboundMailController } from "./inbound-mail.controller.js";
import { UserRepository } from "../auth/user.repository.js";
import { AutomationService } from "./automation.service.js";
import { AutomationController } from "./automation.controller.js";
import { EquipmentController } from "./equipment.controller.js";
import { Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module.js";
import { TicketsController } from "./tickets.controller.js";
import { TicketsRepository } from "./tickets.repository.js";
import { TicketsService } from "./tickets.service.js";
import { AttachmentsService } from "./attachments.service.js";
import { MailerModule } from "./mailer.module.js";
import { TicketNotificationsService } from "./ticket-notifications.service.js";
import { TicketAutoCloseService } from "./ticket-auto-close.service.js";
import { TicketSlaAlertsService } from "./ticket-sla-alerts.service.js";
import { OrganizationSettingsModule } from "../settings/organization-settings.module.js";
import { FormsModule } from "../forms/forms.module.js";
import { SavedRepliesController } from "./saved-replies.controller.js";
import { SavedRepliesService } from "./saved-replies.service.js";
import { TeamsNotificationsController } from "./teams-notifications.controller.js";
import { TeamsWebhookService } from "./teams-webhook.service.js";
import { NotificationOutboxService } from "./notification-outbox.service.js";
import { NotificationOutboxController } from "./notification-outbox.controller.js";
import { TicketRelationsController } from "./ticket-relations.controller.js";
import { InboundMailboxController } from "./inbound-mailbox.controller.js";
import { InboundMailboxService } from "./inbound-mailbox.service.js";

@Module({
  imports: [DatabaseModule, OrganizationSettingsModule, FormsModule, MailerModule],
  controllers: [UserNotificationsController, InboundMailController, InboundMailboxController, AutomationController, EquipmentController, TeamsNotificationsController, NotificationOutboxController, TicketsController, TicketRelationsController, SavedRepliesController],
  providers: [UserRepository, AutomationService, InboundMailboxService, TeamsWebhookService, NotificationOutboxService, TicketsRepository, TicketsService, AttachmentsService, TicketNotificationsService, TicketAutoCloseService, TicketSlaAlertsService, SavedRepliesService],
})
export class TicketsModule {}
