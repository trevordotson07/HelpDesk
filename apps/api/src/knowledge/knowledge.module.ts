import { Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module.js";
import { KnowledgeController } from "./knowledge.controller.js";
import { KnowledgeService } from "./knowledge.service.js";

@Module({ imports: [DatabaseModule], controllers: [KnowledgeController], providers: [KnowledgeService] })
export class KnowledgeModule {}
