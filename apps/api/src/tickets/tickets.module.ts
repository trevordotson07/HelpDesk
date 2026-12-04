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

@Module({
  imports: [DatabaseModule, OrganizationSettingsModule, FormsModule, MailerModule],
  controllers: [TicketsController, SavedRepliesController],
  providers: [TicketsRepository, TicketsService, AttachmentsService, TicketNotificationsService, TicketAutoCloseService, TicketSlaAlertsService, SavedRepliesService],
})
export class TicketsModule {}
