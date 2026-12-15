import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, Post, Query } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import type { AuthUser } from "../auth/auth.types.js";
import { hasPermission } from "../auth/permissions.js";
import { DatabaseService } from "../database/database.service.js";
import { TicketsService } from "./tickets.service.js";
import { parseTicketId, parseWorkspace } from "./ticket.validation.js";

@Controller("tickets/:ticketId/relations")
export class TicketRelationsController {
  constructor(private readonly db: DatabaseService, private readonly tickets: TicketsService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Param("ticketId") rawId: string, @Query("workspace") rawWorkspace?: string) {
    const ticketId = parseTicketId(rawId);
    const workspace = parseWorkspace(rawWorkspace ?? "requester");
    await this.tickets.get(user, workspace, ticketId);
    const rows = await this.db.query<{ id: string; ticket_number: string; title: string }>(`
      SELECT ticket.id, ticket.ticket_number::text, ticket.title FROM ticket_relations relation
      JOIN tickets ticket ON ticket.id = CASE WHEN relation.ticket_a_id = $1 THEN relation.ticket_b_id ELSE relation.ticket_a_id END
      WHERE relation.ticket_a_id = $1 OR relation.ticket_b_id = $1 ORDER BY relation.created_at DESC LIMIT 50
    `, [ticketId]);
    const visible = [];
    for (const row of rows.rows) {
      try { await this.tickets.get(user, workspace, row.id); visible.push({ id: row.id, ticketNumber: row.ticket_number, title: row.title }); }
      catch { /* Never disclose inaccessible related tickets. */ }
    }
    return { related: visible };
  }

  @Post()
  async link(@CurrentUser() user: AuthUser, @Param("ticketId") rawId: string, @Body() value: unknown) {
    if (!hasPermission(user, "tickets.edit")) throw new ForbiddenException("You cannot link tickets.");
    if (!value || typeof value !== "object") throw new BadRequestException("Select a related ticket.");
    const body = value as Record<string, unknown>;
    const workspace = parseWorkspace(body.workspace);
    if (workspace === "requester") throw new ForbiddenException("Switch to a staff workspace.");
    const first = parseTicketId(rawId);
    let second: string;
    if (typeof body.ticketNumber !== "string" || !/^HD-[1-9]\d{0,18}$/i.test(body.ticketNumber)) throw new BadRequestException("Enter a ticket number such as HD-123.");
    const number = body.ticketNumber.slice(3);
    if (BigInt(number) > 9223372036854775807n) throw new BadRequestException("Ticket number is too large.");
    const result = await this.db.query<{ id: string }>("SELECT id FROM tickets WHERE ticket_number = $1::bigint", [number]);
    if (!result.rows[0]) throw new BadRequestException("Related ticket unavailable.");
    second = result.rows[0].id;
    if (first === second) throw new BadRequestException("A ticket cannot relate to itself.");
    await Promise.all([this.tickets.get(user, workspace, first), this.tickets.get(user, workspace, second)]);
    const [a, b] = first < second ? [first, second] : [second, first];
    await this.db.query("INSERT INTO ticket_relations(ticket_a_id,ticket_b_id,created_by) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [a, b, user.id]);
    return { ok: true };
  }

  @Post("merge-preview")
  async previewMerge(@CurrentUser() user: AuthUser, @Param("ticketId") rawId: string, @Body() value: unknown) {
    if (!hasPermission(user, "tickets.edit") || !hasPermission(user, "tickets.change_status")) throw new ForbiddenException("You cannot merge tickets.");
    const body = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const workspace = parseWorkspace(body.workspace);
    if (workspace === "requester") throw new ForbiddenException("Switch to a staff workspace.");
    const number = body.targetTicketNumber;
    if (typeof number !== "string" || !/^HD-[1-9]\d{0,18}$/i.test(number) || BigInt(number.slice(3)) > 9223372036854775807n)
      throw new BadRequestException("Enter a destination such as HD-123.");
    const sourceId = parseTicketId(rawId);
    const targetId = (await this.db.query<{id:string}>("SELECT id FROM tickets WHERE ticket_number=$1::bigint", [number.slice(3)])).rows[0]?.id;
    if (!targetId || targetId === sourceId) throw new BadRequestException("Choose a different, available destination ticket.");
    await Promise.all([this.tickets.get(user, workspace, sourceId), this.tickets.get(user, workspace, targetId)]);
    const rows = (await this.db.query<{id:string;ticket_number:string;title:string;requester_id:string;routed_team_id:string;state_group:string;merged_into_ticket_id:string|null}>(`
      SELECT t.id,t.ticket_number::text,t.title,t.requester_id,t.routed_team_id,s.state_group,t.merged_into_ticket_id
      FROM tickets t JOIN ticket_statuses s ON s.id=t.status_id WHERE t.id=ANY($1::uuid[])`, [[sourceId,targetId]])).rows;
    const source=rows.find(r=>r.id===sourceId), target=rows.find(r=>r.id===targetId);
    if (!source || !target || source.merged_into_ticket_id || target.merged_into_ticket_id) throw new BadRequestException("One ticket has already been merged.");
    if (source.requester_id!==target.requester_id || source.routed_team_id!==target.routed_team_id) throw new BadRequestException("Only tickets from the same requester and team can be merged.");
    if (![source,target].every(r=>["new","active","waiting"].includes(r.state_group))) throw new BadRequestException("Both tickets must be open.");
    if ((await this.db.query("SELECT 1 FROM equipment_requests WHERE ticket_id=ANY($1::uuid[]) LIMIT 1",[[sourceId,targetId]])).rowCount) throw new BadRequestException("Equipment requests cannot be merged.");
    if ((await this.db.query("SELECT 1 FROM tickets WHERE merged_into_ticket_id=$1 LIMIT 1",[sourceId])).rowCount) throw new BadRequestException("This ticket already contains merged requests.");
    const followers=(await this.db.query<{ticket_id:string;user_id:string;access_level:string}>("SELECT ticket_id,user_id,access_level FROM ticket_followers WHERE ticket_id=ANY($1::uuid[]) ORDER BY user_id,access_level",[[sourceId,targetId]])).rows;
    const signature=(id:string)=>followers.filter(r=>r.ticket_id===id).map(r=>r.user_id+":"+r.access_level).join("|");
    if (signature(sourceId)!==signature(targetId)) throw new BadRequestException("Both tickets must have the same followers and access levels. Link them instead.");
    const counts=(await this.db.query<{comments:number;attachments:number;activity:number}>(`SELECT
      (SELECT count(*)::int FROM ticket_comments WHERE ticket_id=$1) AS comments,
      (SELECT count(*)::int FROM ticket_attachments WHERE ticket_id=$1) AS attachments,
      (SELECT count(*)::int FROM ticket_activity WHERE ticket_id=$1) AS activity`,[sourceId])).rows[0];
    return {source:{number:source.ticket_number,title:source.title},target:{number:target.ticket_number,title:target.title},counts};
  }

  @Post("merge")
  async merge(@CurrentUser() user: AuthUser, @Param("ticketId") rawSourceId: string, @Body() value: unknown) {
    if (!hasPermission(user, "tickets.edit") || !hasPermission(user, "tickets.change_status")) throw new ForbiddenException("You cannot merge tickets.");
    if (!value || typeof value !== "object") throw new BadRequestException("Choose a destination ticket.");
    const body = value as Record<string, unknown>;
    const workspace = parseWorkspace(body.workspace);
    if (workspace === "requester") throw new ForbiddenException("Switch to a staff workspace.");
    if (typeof body.targetTicketNumber !== "string" || !/^HD-[1-9]\d{0,18}$/i.test(body.targetTicketNumber)
      || BigInt(body.targetTicketNumber.slice(3)) > 9223372036854775807n) throw new BadRequestException("Enter a destination such as HD-123.");
    const sourceId = parseTicketId(rawSourceId);
    const found = await this.db.query<{ id: string }>("SELECT id FROM tickets WHERE ticket_number=$1::bigint", [body.targetTicketNumber.slice(3)]);
    const targetId = found.rows[0]?.id;
    if (!targetId || targetId === sourceId) throw new BadRequestException("Choose a different, available destination ticket.");
    await Promise.all([this.tickets.get(user, workspace, sourceId), this.tickets.get(user, workspace, targetId)]);
    return this.db.transaction(async () => {
      const locked = await this.db.query<{ id: string; ticket_number: string; title: string; description: string; custom_fields: Record<string, unknown>; created_at: Date; requester_id: string; routed_team_id: string; state_group: string; merged_into_ticket_id: string | null }>(`
        SELECT t.id,t.ticket_number::text,t.title,t.description,t.custom_fields,t.created_at,t.requester_id,t.routed_team_id,s.state_group,t.merged_into_ticket_id
        FROM tickets t JOIN ticket_statuses s ON s.id=t.status_id
        WHERE t.id=ANY($1::uuid[]) ORDER BY t.id FOR UPDATE OF t
      `, [[sourceId, targetId]]);
      const source = locked.rows.find((row) => row.id === sourceId);
      const target = locked.rows.find((row) => row.id === targetId);
      if (!source || !target || source.merged_into_ticket_id || target.merged_into_ticket_id) throw new BadRequestException("One ticket has already been merged.");
      if (source.requester_id !== target.requester_id || source.routed_team_id !== target.routed_team_id) throw new BadRequestException("Only tickets from the same requester and team can be merged.");
      if (!["new", "active", "waiting"].includes(source.state_group) || !["new", "active", "waiting"].includes(target.state_group)) throw new BadRequestException("Both tickets must be open.");
      const equipment = await this.db.query("SELECT 1 FROM equipment_requests WHERE ticket_id=ANY($1::uuid[]) LIMIT 1", [[sourceId, targetId]]);
      if (equipment.rowCount) throw new BadRequestException("Equipment requests cannot be merged.");
      const child = await this.db.query("SELECT 1 FROM tickets WHERE merged_into_ticket_id=$1 LIMIT 1", [sourceId]);
      if (child.rowCount) throw new BadRequestException("This ticket already contains merged requests.");
      const followers = await this.db.query<{ ticket_id: string; user_id: string; access_level: string }>(
        "SELECT ticket_id,user_id,access_level FROM ticket_followers WHERE ticket_id=ANY($1::uuid[]) ORDER BY user_id,access_level", [[sourceId, targetId]],
      );
      const signature = (ticketId: string) => followers.rows.filter((row) => row.ticket_id === ticketId).map((row) => `${row.user_id}:${row.access_level}`).join("|");
      if (signature(sourceId) !== signature(targetId)) throw new BadRequestException("Both tickets must have the same followers and access levels. Link them instead.");

      const originalFields = Object.entries(source.custom_fields ?? {}).map(([key, field]) => {
        const value = typeof field === "string" ? field : JSON.stringify(field);
        return `${key}: ${value ?? ""}`;
      }).join("\n");
      const originalRequest = `[Merged request HD-${source.ticket_number} · ${source.title}]\n\n${source.description.trim()}${originalFields ? `\n\nOriginal request fields:\n${originalFields}` : ""}`;
      if (source.description.trim() || originalFields) {
        await this.db.query(`
          INSERT INTO ticket_comments(ticket_id,author_id,body,is_internal,created_at,updated_at)
          VALUES($1,$2,$3,false,$4,$4)
        `, [targetId, source.requester_id, originalRequest, source.created_at]);
      }
      await this.db.query("UPDATE ticket_comments SET ticket_id=$2,origin_ticket_number=COALESCE(origin_ticket_number,$3::bigint) WHERE ticket_id=$1", [sourceId, targetId, source.ticket_number]);
      await this.db.query("UPDATE ticket_attachments SET ticket_id=$2,origin_ticket_number=COALESCE(origin_ticket_number,$3::bigint) WHERE ticket_id=$1", [sourceId, targetId, source.ticket_number]);
      await this.db.query("UPDATE ticket_activity SET ticket_id=$2,origin_ticket_number=COALESCE(origin_ticket_number,$3::bigint) WHERE ticket_id=$1", [sourceId, targetId, source.ticket_number]);
      await this.db.query(`
        INSERT INTO ticket_relations(ticket_a_id,ticket_b_id,created_by)
        SELECT LEAST($2::uuid,CASE WHEN ticket_a_id=$1 THEN ticket_b_id ELSE ticket_a_id END),
          GREATEST($2::uuid,CASE WHEN ticket_a_id=$1 THEN ticket_b_id ELSE ticket_a_id END),$3
        FROM ticket_relations WHERE (ticket_a_id=$1 OR ticket_b_id=$1)
          AND CASE WHEN ticket_a_id=$1 THEN ticket_b_id ELSE ticket_a_id END <> $2
        ON CONFLICT DO NOTHING
      `, [sourceId, targetId, user.id]);
      await this.db.query("DELETE FROM ticket_relations WHERE ticket_a_id=$1 OR ticket_b_id=$1", [sourceId]);
      await this.db.query(`
        INSERT INTO ticket_activity(ticket_id,actor_id,event_key,details)
        VALUES($1,$2,'merged_from',jsonb_build_object('sourceTicketNumber',$3::text,'sourceTitle',$4::text))
      `, [targetId, user.id, source.ticket_number, source.title]);
      await this.db.query(`
        UPDATE tickets SET merged_into_ticket_id=$2,status_id=(SELECT id FROM ticket_statuses WHERE key='closed'),
          closed_at=now(),updated_at=now() WHERE id=$1
      `, [sourceId, targetId]);
      await this.db.query("UPDATE tickets SET updated_at=now() WHERE id=$1", [targetId]);
      return { targetTicketId: targetId, targetTicketNumber: target.ticket_number };
    });
  }

  @Delete(":otherId")
  async unlink(@CurrentUser() user: AuthUser, @Param("ticketId") rawId: string, @Param("otherId") rawOtherId: string, @Body() value: unknown) {
    if (!hasPermission(user, "tickets.edit")) throw new ForbiddenException("You cannot unlink tickets.");
    const workspace = parseWorkspace((value as { workspace?: string } | undefined)?.workspace);
    if (workspace === "requester") throw new ForbiddenException("Switch to a staff workspace.");
    const first = parseTicketId(rawId); const second = parseTicketId(rawOtherId);
    await Promise.all([this.tickets.get(user, workspace, first), this.tickets.get(user, workspace, second)]);
    const [a, b] = first < second ? [first, second] : [second, first];
    await this.db.query("DELETE FROM ticket_relations WHERE ticket_a_id=$1 AND ticket_b_id=$2", [a, b]);
    return { ok: true };
  }
}
