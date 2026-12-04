import { Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module.js";
import { DashboardController } from "./dashboard.controller.js";
import { DashboardService } from "./dashboard.service.js";
import { OrganizationSettingsModule } from "../settings/organization-settings.module.js";

@Module({
  imports: [DatabaseModule, OrganizationSettingsModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
