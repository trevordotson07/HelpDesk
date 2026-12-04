import { Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module.js";
import { AdminFormsController } from "./admin-forms.controller.js";
import { FormsController } from "./forms.controller.js";
import { OrganizationFormsService } from "./organization-forms.service.js";

@Module({
  imports: [DatabaseModule],
  controllers: [FormsController, AdminFormsController],
  providers: [OrganizationFormsService],
  exports: [OrganizationFormsService],
})
export class FormsModule {}
