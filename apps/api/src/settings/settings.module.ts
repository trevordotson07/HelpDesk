import { Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module.js";
import { OrganizationSettingsModule } from "./organization-settings.module.js";
import { AdminSettingsController } from "./admin-settings.controller.js";
import { RetentionService } from "./retention.service.js";
import { SavedViewsController } from "./saved-views.controller.js";
import { SavedViewsService } from "./saved-views.service.js";

@Module({
  imports: [DatabaseModule, OrganizationSettingsModule],
  controllers: [AdminSettingsController, SavedViewsController],
  providers: [RetentionService, SavedViewsService],
})
export class SettingsModule {}
