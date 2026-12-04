import { Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module.js";
import { AdminBrandingController, PublicBrandingController } from "./appearance.controller.js";
import { AppearanceService } from "./appearance.service.js";

@Module({
  imports: [DatabaseModule],
  controllers: [PublicBrandingController, AdminBrandingController],
  providers: [AppearanceService],
  exports: [AppearanceService],
})
export class AppearanceModule {}
