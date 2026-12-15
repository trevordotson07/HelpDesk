import { Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module.js";
import { HealthController } from "./health.controller.js";
import { OperationsController } from "./operations.controller.js";

@Module({
  imports: [DatabaseModule],
  controllers: [HealthController, OperationsController],
})
export class HealthModule {}
