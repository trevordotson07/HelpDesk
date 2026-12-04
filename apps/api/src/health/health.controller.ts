import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { Public } from "@nestjs/authentication";
import { DatabaseService } from "../database/database.service.js";

@Controller("health")
export class HealthController {
  constructor(private readonly database: DatabaseService) {}

  @Public()
  @Get()
  getHealth(): { status: "ok"; service: "helpdesk-api" } {
    return { status: "ok", service: "helpdesk-api" };
  }

  @Public()
  @Get("ready")
  async getReadiness(): Promise<{ status: "ok"; database: "available" }> {
    if (!(await this.database.isReady())) {
      throw new ServiceUnavailableException({ status: "unavailable", database: "not_ready" });
    }
    return { status: "ok", database: "available" };
  }
}
