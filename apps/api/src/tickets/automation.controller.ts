import { Body, Controller, Delete, Get, Param, Post } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import type { AuthUser } from "../auth/auth.types.js";
import { AutomationService } from "./automation.service.js";
@Controller("admin/automation-rules")
export class AutomationController {
 constructor(private readonly rules:AutomationService) {}
 @Get() async list(@CurrentUser() u:AuthUser) { return {rules:await this.rules.list(u)}; }
 @Post() async save(@CurrentUser() u:AuthUser,@Body() b:unknown) { return {rule:await this.rules.save(u,b)}; }
 @Delete(":id") async remove(@CurrentUser() u:AuthUser,@Param("id") id:string) { await this.rules.remove(u,id); return {ok:true}; }
}
