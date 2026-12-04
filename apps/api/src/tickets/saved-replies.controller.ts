import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import type { AuthUser } from "../auth/auth.types.js";
import { SavedRepliesService } from "./saved-replies.service.js";
import { parseSavedReplyId, parseSavedReplyInput } from "./saved-replies.validation.js";

@Controller("saved-replies")
export class SavedRepliesController {
  constructor(private readonly savedReplies: SavedRepliesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.savedReplies.list(user);
  }

  @Post()
  @HttpCode(201)
  create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.savedReplies.createShared(user, parseSavedReplyInput(body));
  }

  @Post("mine")
  @HttpCode(201)
  createPersonal(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.savedReplies.createPersonal(user, parseSavedReplyInput(body));
  }

  @Patch(":replyId")
  update(@CurrentUser() user: AuthUser, @Param("replyId") replyId: string, @Body() body: unknown) {
    return this.savedReplies.updateShared(user, parseSavedReplyId(replyId), parseSavedReplyInput(body));
  }

  @Patch("mine/:replyId")
  updatePersonal(@CurrentUser() user: AuthUser, @Param("replyId") replyId: string, @Body() body: unknown) {
    return this.savedReplies.updatePersonal(user, parseSavedReplyId(replyId), parseSavedReplyInput(body));
  }

  @Delete(":replyId")
  remove(@CurrentUser() user: AuthUser, @Param("replyId") replyId: string) {
    return this.savedReplies.removeShared(user, parseSavedReplyId(replyId));
  }

  @Delete("mine/:replyId")
  removePersonal(@CurrentUser() user: AuthUser, @Param("replyId") replyId: string) {
    return this.savedReplies.removePersonal(user, parseSavedReplyId(replyId));
  }
}
