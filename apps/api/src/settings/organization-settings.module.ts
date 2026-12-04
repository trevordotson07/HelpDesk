import { Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module.js";
import { OrganizationSettingsService } from "./organization-settings.service.js";

@Module({
  imports: [DatabaseModule],
  providers: [OrganizationSettingsService],
  exports: [OrganizationSettingsService],
})
export class OrganizationSettingsModule {}
