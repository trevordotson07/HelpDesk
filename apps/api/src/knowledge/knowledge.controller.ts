import { Body, Controller, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import type { AuthUser } from "../auth/auth.types.js";
import { KnowledgeService } from "./knowledge.service.js";

@Controller("knowledge")
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeService) {}

  @Get("categories")
  categories(@CurrentUser() user: AuthUser) { return this.knowledge.categories(user); }

  @Post("categories")
  createCategory(@CurrentUser() user: AuthUser, @Body() body: unknown) { return this.knowledge.createCategory(user, body); }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query("q") q?: string, @Query("category") category?: string, @Query("offset") offset?:string) {
    return this.knowledge.list(user, q, category, Number(offset ?? 0));
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() body: unknown) { return this.knowledge.create(user, body); }

  @Get("feedback/summary")
  feedbackSummary(@CurrentUser() user:AuthUser){return this.knowledge.feedbackSummary(user);}
  @Post(":id/feedback")
  feedback(@CurrentUser() user:AuthUser,@Param("id") id:string,@Body() body:unknown){return this.knowledge.feedback(user,id,body);}

  @Get(":id/revisions")
  revisions(@CurrentUser() user: AuthUser, @Param("id") id: string, @Query("offset") offset?:string) { return this.knowledge.revisions(user, id, Number(offset ?? 0)); }

  @Get(":id")
  get(@CurrentUser() user: AuthUser, @Param("id") id: string) { return this.knowledge.get(user, id); }

  @Patch(":id")
  update(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.knowledge.update(user, id, body);
  }
}
