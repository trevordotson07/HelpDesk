import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { minutes, ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { TutorialsModule } from "./tutorials/tutorials.module.js";
import { UpdatesModule } from "./updates/updates.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { accountEmail, accountEmailAndIp } from "./auth/account-email.js";
import { HealthModule } from "./health/health.module.js";
import { TicketsModule } from "./tickets/tickets.module.js";
import { SettingsModule } from "./settings/settings.module.js";
import { FormsModule } from "./forms/forms.module.js";
import { DashboardModule } from "./dashboard/dashboard.module.js";
import { AppearanceModule } from "./appearance/appearance.module.js";
import { TeamsModule } from "./teams/teams.module.js";
import { KnowledgeModule } from "./knowledge/knowledge.module.js";

@Module({
  imports: [
    ThrottlerModule.forRoot([
      { name: "default", ttl: minutes(1), limit: 100 },
      {
        name: "account",
        ttl: minutes(15),
        limit: 5,
        skipIf: (context) => {
          const request = context.switchToHttp().getRequest();
          return typeof request.body?.email !== "string";
        },
        getTracker: accountEmailAndIp,
      },
      {
        name: "email",
        ttl: minutes(15),
        limit: 30,
        skipIf: (context) => {
          const request = context.switchToHttp().getRequest();
          return typeof request.body?.email !== "string";
        },
        getTracker: accountEmail,
      },
    ]),
    AuthModule,
    HealthModule,
    TicketsModule,
    SettingsModule,
    FormsModule,
    DashboardModule,
    AppearanceModule,
    TeamsModule,
    KnowledgeModule,
    UpdatesModule,
    TutorialsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
