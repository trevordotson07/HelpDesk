import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DatabaseService } from "../database/database.service.js";
import type { AuthUser } from "../auth/auth.types.js";
import type { AddCommentInput, CreateTicketInput, SubmitTicketFeedbackInput, TicketActivityView, TicketAssignmentOptions, TicketAssignmentView, TicketAssigneeView, TicketAttachmentView, TicketCommentView, TicketDetail, TicketFollowerAccessLevel, TicketFollowerOptions, TicketFollowerView, TicketSatisfactionFeedback, TicketView, UpdateTicketAssignmentInput, UpdateTicketDetailsInput, UpdateTicketFollowersInput, UpdateTicketStatusInput, WorkspaceRole } from "./ticket.types.js";

export interface NewTicketAttachment {
  storageKey: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  commentId: string | null;
}

interface TicketAttachmentRow {
  id: string;
  comment_id: string | null;
  original_name: string;
  content_type: string;
  size_bytes: string | number;
  created_at: Date;
  storage_key?: string;
  origin_ticket_number?: string | null;
}

interface TicketRow {
  id: string;
  ticket_number: string;
  title: string;
  description: string;
  requester_id: string;
  requester_name: string;
  category_key: string;
  category_name: string;
  priority_key: string;
  priority_name: string;
  status_key: string;
  status_name: string;
  status_group: string;
  team_key: string;
  team_id: string;
  team_name: string;
  assignee_id: string | null;
  assignee_name: string | null;
  is_primary_assignee: boolean;
  is_following: boolean;
  is_co_assignee: boolean;
  custom_fields: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
  merged_into_ticket_id?: string | null;
}

@Injectable()
export class TicketsRepository {
  constructor(private readonly database: DatabaseService) {}

  async isContributorFollower(userId: string, ticketId: string): Promise<boolean> {
    const result = await this.database.query<{ allowed: boolean }>(`
      SELECT EXISTS (
        SELECT 1 FROM ticket_followers
        WHERE ticket_id = $1 AND user_id = $2 AND access_level = 'contributor'
      ) AS allowed
    `, [ticketId, userId]);
    return result.rows[0]?.allowed === true;
  }

  async canWriteInRequesterWorkspace(userId: string, ticketId: string): Promise<boolean> {
    const result = await this.database.query<{ allowed: boolean }>(`
      SELECT EXISTS (
        SELECT 1 FROM tickets ticket
        WHERE ticket.id = $1
          AND (
            ticket.requester_id = $2
            OR EXISTS (
              SELECT 1 FROM ticket_followers follower
              WHERE follower.ticket_id = ticket.id
                AND follower.user_id = $2
                AND follower.access_level = 'contributor'
            )
          )
      ) AS allowed
    `, [ticketId, userId]);
    return result.rows[0]?.allowed === true;
  }

  async listForWorkspace(user: AuthUser, workspace: WorkspaceRole, limit = 200, offset = 0): Promise<TicketView[]> {
    const result = await this.database.query<TicketRow>(`
      SELECT
        t.id,
        t.ticket_number::text,
        t.title,
        t.description,
        t.requester_id,
        requester.display_name AS requester_name,
        category.key AS category_key,
        category.name AS category_name,
        priority.key AS priority_key,
        priority.name AS priority_name,
        status.key AS status_key,
        status.name AS status_name,
        status.state_group AS status_group,
        team.key AS team_key,
        team.id AS team_id,
        team.name AS team_name,
        t.primary_assignee_id AS assignee_id,
        assignee.display_name AS assignee_name,
        t.primary_assignee_id = $1 AS is_primary_assignee,
        EXISTS (SELECT 1 FROM ticket_followers tf WHERE tf.ticket_id = t.id AND tf.user_id = $1) AS is_following,
        EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $1) AS is_co_assignee,
        t.custom_fields,
        t.created_at,
        t.updated_at
      FROM tickets t
      JOIN users requester ON requester.id = t.requester_id
      JOIN ticket_categories category ON category.id = t.category_id
      JOIN ticket_priorities priority ON priority.id = t.priority_id
      JOIN ticket_statuses status ON status.id = t.status_id
      JOIN teams team ON team.id = t.routed_team_id
      LEFT JOIN users assignee ON assignee.id = t.primary_assignee_id
      WHERE t.merged_into_ticket_id IS NULL AND (
        $3::text = 'admin'
        OR (
          $3::text = 'agent'
          AND (
            t.routed_team_id = ANY($2::uuid[])
            OR t.primary_assignee_id = $1
            OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $1)
          )
        )
        OR (
          $3::text = 'requester'
          AND (
            t.requester_id = $1
            OR EXISTS (SELECT 1 FROM ticket_followers tf WHERE tf.ticket_id = t.id AND tf.user_id = $1)
          )
        )
      )
      ORDER BY t.updated_at DESC, t.ticket_number DESC
      LIMIT $4 OFFSET $5
    `, [user.id, user.teamIds, workspace, limit, offset]);

    return result.rows.map((row) => this.toView(row));
  }

  async pageForWorkspace(user:AuthUser,workspace:WorkspaceRole,limit:number,offset:number,filter:{priorities:string[];statuses:string[];teams:string[];assignee:string;scope:string;overdueIds:string[]|null}) {
    const result=await this.database.query<TicketRow & {total:string}>(`
      SELECT t.id,t.ticket_number::text,t.title,t.description,t.requester_id,requester.display_name AS requester_name,
        category.key AS category_key,category.name AS category_name,priority.key AS priority_key,priority.name AS priority_name,
        status.key AS status_key,status.name AS status_name,status.state_group AS status_group,
        team.key AS team_key,team.id AS team_id,team.name AS team_name,t.primary_assignee_id AS assignee_id,
        assignee.display_name AS assignee_name,t.primary_assignee_id=$1 AS is_primary_assignee,
        EXISTS(SELECT 1 FROM ticket_followers f WHERE f.ticket_id=t.id AND f.user_id=$1) AS is_following,
        EXISTS(SELECT 1 FROM ticket_co_assignees c WHERE c.ticket_id=t.id AND c.user_id=$1) AS is_co_assignee,
        t.custom_fields,t.created_at,t.updated_at,count(*) OVER()::text AS total
      FROM tickets t JOIN users requester ON requester.id=t.requester_id
      JOIN ticket_categories category ON category.id=t.category_id JOIN ticket_priorities priority ON priority.id=t.priority_id
      JOIN ticket_statuses status ON status.id=t.status_id JOIN teams team ON team.id=t.routed_team_id
      LEFT JOIN users assignee ON assignee.id=t.primary_assignee_id
      WHERE t.merged_into_ticket_id IS NULL AND (
        $3::text='admin' OR $3='agent' AND (t.routed_team_id=ANY($2::uuid[]) OR t.primary_assignee_id=$1 OR EXISTS(SELECT 1 FROM ticket_co_assignees c WHERE c.ticket_id=t.id AND c.user_id=$1))
        OR $3='requester' AND (t.requester_id=$1 OR EXISTS(SELECT 1 FROM ticket_followers f WHERE f.ticket_id=t.id AND f.user_id=$1)))
      AND (cardinality($6::text[])=0 OR priority.key=ANY($6))
      AND (cardinality($7::text[])=0 OR status.key=ANY($7))
      AND (cardinality($8::uuid[])=0 OR t.routed_team_id=ANY($8))
      AND ($9::text<>'me' OR t.primary_assignee_id=$1 OR EXISTS(SELECT 1 FROM ticket_co_assignees c WHERE c.ticket_id=t.id AND c.user_id=$1))
      AND ($9<>'unassigned' OR t.primary_assignee_id IS NULL)
      AND ($10::text<>'mine' OR t.requester_id=$1)
      AND ($10<>'following' OR EXISTS(SELECT 1 FROM ticket_followers f WHERE f.ticket_id=t.id AND f.user_id=$1))
      AND ($10<>'waiting' OR status.key='waiting_on_requester')
      AND ($11::uuid[] IS NULL OR t.id=ANY($11))
      ORDER BY t.updated_at DESC,t.ticket_number DESC,t.id DESC LIMIT $4 OFFSET $5
    `,[user.id,user.teamIds,workspace,limit,offset,filter.priorities,filter.statuses,filter.teams,filter.assignee,filter.scope,filter.overdueIds]);
    return {tickets:result.rows.map(row=>this.toView(row)),total:Number(result.rows[0]?.total??0)};
  }

  async searchForWorkspace(user: AuthUser, workspace: WorkspaceRole, query: string): Promise<TicketView[]> {
    const tokens = query.match(/[\p{L}\p{N}]+/gu) ?? [];
    const fullTextQuery = tokens.map((token) => `${token}:*`).join(" & ");
    const ticketNumberPrefix = query.match(/^(?:HD-)?(\d+)$/i)?.[1]?.replace(/^0+(?=\d)/, "") ?? null;
    const escapedSearchPrefix = query.replace(/[\\%_]/g, (character) => `\\${character}`) + "%";
    const result = await this.database.query<TicketRow>(`
      SELECT
        t.id,
        t.ticket_number::text,
        t.title,
        t.description,
        t.requester_id,
        requester.display_name AS requester_name,
        category.key AS category_key,
        category.name AS category_name,
        priority.key AS priority_key,
        priority.name AS priority_name,
        status.key AS status_key,
        status.name AS status_name,
        status.state_group AS status_group,
        team.key AS team_key,
        team.id AS team_id,
        team.name AS team_name,
        t.primary_assignee_id AS assignee_id,
        assignee.display_name AS assignee_name,
        t.primary_assignee_id = $1 AS is_primary_assignee,
        EXISTS (SELECT 1 FROM ticket_followers tf WHERE tf.ticket_id = t.id AND tf.user_id = $1) AS is_following,
        EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $1) AS is_co_assignee,
        t.custom_fields,
        t.created_at,
        t.updated_at
      FROM tickets t
      JOIN users requester ON requester.id = t.requester_id
      JOIN ticket_categories category ON category.id = t.category_id
      JOIN ticket_priorities priority ON priority.id = t.priority_id
      JOIN ticket_statuses status ON status.id = t.status_id
      JOIN teams team ON team.id = t.routed_team_id
      LEFT JOIN users assignee ON assignee.id = t.primary_assignee_id
      WHERE t.merged_into_ticket_id IS NULL AND (
        $3::text = 'admin'
        OR (
          $3::text = 'agent'
          AND (
            t.routed_team_id = ANY($2::uuid[])
            OR t.primary_assignee_id = $1
            OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $1)
          )
        )
        OR (
          $3::text = 'requester'
          AND (
            t.requester_id = $1
            OR EXISTS (SELECT 1 FROM ticket_followers tf WHERE tf.ticket_id = t.id AND tf.user_id = $1)
          )
        )
      )
        AND (
          ($5::text IS NOT NULL AND t.ticket_number::text LIKE $5 || '%')
          OR ($4::text <> '' AND t.search_document @@ to_tsquery('simple', $4))
          OR lower(requester.display_name) LIKE lower($6) ESCAPE E'\\\\'
          OR lower(requester.email) LIKE lower($6) ESCAPE E'\\\\'
          OR lower(category.name) LIKE lower($6) ESCAPE E'\\\\'
          OR lower(priority.name) LIKE lower($6) ESCAPE E'\\\\'
          OR lower(status.name) LIKE lower($6) ESCAPE E'\\\\'
          OR lower(team.name) LIKE lower($6) ESCAPE E'\\\\'
          OR lower(COALESCE(assignee.display_name, '')) LIKE lower($6) ESCAPE E'\\\\'
        )
      ORDER BY t.updated_at DESC, t.ticket_number DESC
      LIMIT 8
    `, [user.id, user.teamIds, workspace, fullTextQuery, ticketNumberPrefix, escapedSearchPrefix]);

    return result.rows.map((row) => this.toView(row));
  }

  async getForWorkspace(user: AuthUser, workspace: WorkspaceRole, ticketId: string): Promise<TicketDetail> {
    const result = await this.database.query<TicketRow>(`
      SELECT
        t.id,
        t.ticket_number::text,
        t.title,
        t.description,
        t.requester_id,
        requester.display_name AS requester_name,
        category.key AS category_key,
        category.name AS category_name,
        priority.key AS priority_key,
        priority.name AS priority_name,
        status.key AS status_key,
        status.name AS status_name,
        status.state_group AS status_group,
        team.key AS team_key,
        team.id AS team_id,
        team.name AS team_name,
        t.primary_assignee_id AS assignee_id,
        assignee.display_name AS assignee_name,
        t.primary_assignee_id = $2 AS is_primary_assignee,
        EXISTS (SELECT 1 FROM ticket_followers tf WHERE tf.ticket_id = t.id AND tf.user_id = $2) AS is_following,
        EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $2) AS is_co_assignee,
        t.custom_fields,
        t.created_at,
        t.updated_at
        ,t.merged_into_ticket_id
      FROM tickets t
      JOIN users requester ON requester.id = t.requester_id
      JOIN ticket_categories category ON category.id = t.category_id
      JOIN ticket_priorities priority ON priority.id = t.priority_id
      JOIN ticket_statuses status ON status.id = t.status_id
      JOIN teams team ON team.id = t.routed_team_id
      LEFT JOIN users assignee ON assignee.id = t.primary_assignee_id
      WHERE t.id = $1
        AND (
          $4::text = 'admin'
          OR ($4::text = 'agent' AND (
            t.routed_team_id = ANY($3::uuid[])
            OR t.primary_assignee_id = $2
            OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $2)
          ))
          OR ($4::text = 'requester' AND (
            t.requester_id = $2
            OR EXISTS (SELECT 1 FROM ticket_followers tf WHERE tf.ticket_id = t.id AND tf.user_id = $2)
          ))
        )
    `, [ticketId, user.id, user.teamIds, workspace]);
    const row = result.rows[0];
    if (!row) throw new NotFoundException("That ticket is unavailable.");
    if (row.merged_into_ticket_id) return this.getForWorkspace(user, workspace, row.merged_into_ticket_id);

    const comments = await this.database.query<{
      id: string;
      author_id: string;
      author_name: string;
      body: string;
      is_internal: boolean;
      created_at: Date;
      origin_ticket_number: string | null;
    }>(`
      SELECT comment.id, comment.author_id, author.display_name AS author_name,
        comment.body, comment.is_internal, comment.created_at, CAST(comment.origin_ticket_number AS text) AS origin_ticket_number
      FROM ticket_comments comment
      JOIN users author ON author.id = comment.author_id
      WHERE comment.ticket_id = $1 AND ($2::text <> 'requester' OR comment.is_internal = false)
      ORDER BY comment.created_at ASC, comment.id ASC
    `, [ticketId, workspace]);

    const attachments = await this.database.query<TicketAttachmentRow>(`
      SELECT attachment.id, attachment.comment_id, attachment.original_name,
        attachment.content_type, attachment.size_bytes::text, attachment.created_at, CAST(attachment.origin_ticket_number AS text) AS origin_ticket_number
      FROM ticket_attachments attachment
      LEFT JOIN ticket_comments comment ON comment.id = attachment.comment_id
      WHERE attachment.ticket_id = $1
        AND ($2::text <> 'requester' OR comment.id IS NULL OR comment.is_internal = false)
      ORDER BY attachment.created_at ASC, attachment.id ASC
    `, [ticketId, workspace]);

    const activity = await this.database.query<{
      id: string;
      actor_name: string;
      event_key: string;
      details: Record<string, unknown>;
      reason: string | null;
      created_at: Date;
      origin_ticket_number: string | null;
    }>(`
      SELECT activity.id::text, COALESCE(actor.display_name, 'System') AS actor_name,
        activity.event_key, activity.details, activity.reason, activity.created_at, CAST(activity.origin_ticket_number AS text) AS origin_ticket_number
      FROM ticket_activity activity
      LEFT JOIN users actor ON actor.id = activity.actor_id
      WHERE activity.ticket_id = $1
        AND ($2::text <> 'requester' OR activity.visible_to_requester = true)
      ORDER BY activity.created_at ASC, activity.id ASC
    `, [ticketId, workspace]);

    const followers = (await this.database.query<{
      user_id: string;
      display_name: string;
      access_level: TicketFollowerAccessLevel;
    }>(`
      SELECT follower.user_id, user_record.display_name, follower.access_level
      FROM ticket_followers follower
      JOIN users user_record ON user_record.id = follower.user_id
      WHERE follower.ticket_id = $1
      ORDER BY lower(user_record.display_name), user_record.id
    `, [ticketId])).rows.map((follower): TicketFollowerView => ({
      userId: follower.user_id,
      displayName: follower.display_name,
      accessLevel: follower.access_level,
    }));

    const coAssignees: TicketAssigneeView[] = workspace === "requester" ? [] : (await this.database.query<{
      id: string;
      display_name: string;
    }>(`
      SELECT user_record.id, user_record.display_name
      FROM ticket_co_assignees co_assignee
      JOIN users user_record ON user_record.id = co_assignee.user_id
      WHERE co_assignee.ticket_id = $1
      ORDER BY lower(user_record.display_name), user_record.id
    `, [ticketId])).rows.map((assignee) => ({ id: assignee.id, displayName: assignee.display_name }));

    let feedbackSubmitted = false;
    let satisfactionFeedback: TicketSatisfactionFeedback | null = null;
    const canViewFeedback = workspace === "admin"
      || (workspace === "agent" && (row.is_primary_assignee || row.is_co_assignee));
    if (canViewFeedback) {
      const feedback = await this.database.query<{ rating: number; comment: string | null; created_at: Date }>(`
        SELECT rating, comment, created_at
        FROM ticket_satisfaction_feedback
        WHERE ticket_id = $1
      `, [ticketId]);
      const saved = feedback.rows[0];
      if (saved) {
        feedbackSubmitted = true;
        satisfactionFeedback = { rating: saved.rating, comment: saved.comment, createdAt: saved.created_at.toISOString() };
      }
    } else if (workspace === "requester" && row.requester_id === user.id) {
      const feedback = await this.database.query<{ submitted: boolean }>(`
        SELECT EXISTS (SELECT 1 FROM ticket_satisfaction_feedback WHERE ticket_id = $1) AS submitted
      `, [ticketId]);
      feedbackSubmitted = feedback.rows[0]?.submitted === true;
    }

    return {
      ...this.toView(row),
      comments: comments.rows.map((comment) => this.toCommentView(comment)),
      attachments: attachments.rows.map((attachment) => this.toAttachmentView(attachment)),
      activity: activity.rows.map((event): TicketActivityView => ({
        id: event.id,
        actorName: event.actor_name,
        eventKey: event.event_key,
        details: event.details ?? {},
        reason: event.reason,
        createdAt: event.created_at.toISOString(),
        originTicketNumber: event.origin_ticket_number,
      })),
      coAssignees,
      followers,
      viewerFollowerAccessLevel: workspace === "requester" && row.requester_id !== user.id
        ? followers.find((follower) => follower.userId === user.id)?.accessLevel ?? null
        : null,
      satisfactionEnabled: false,
      feedbackSubmitted,
      satisfactionFeedback,
    };
  }

  async submitFeedback(user: AuthUser, ticketId: string, input: SubmitTicketFeedbackInput): Promise<TicketSatisfactionFeedback> {
    const ticket = await this.database.query<{ status_group: string }>(`
      SELECT status.state_group AS status_group
      FROM tickets ticket
      JOIN ticket_statuses status ON status.id = ticket.status_id
      WHERE ticket.id = $1 AND ticket.requester_id = $2
    `, [ticketId, user.id]);
    const record = ticket.rows[0];
    if (!record) throw new NotFoundException("That ticket is unavailable.");
    if (record.status_group !== "closed") throw new BadRequestException("Feedback is available after a ticket closes.");

    const result = await this.database.query<{ rating: number; comment: string | null; created_at: Date }>(`
      INSERT INTO ticket_satisfaction_feedback (ticket_id, requester_id, rating, comment)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (ticket_id) DO NOTHING
      RETURNING rating, comment, created_at
    `, [ticketId, user.id, input.rating, input.comment]);
    const saved = result.rows[0];
    if (!saved) throw new ConflictException("Feedback has already been submitted for this ticket.");
    return { rating: saved.rating, comment: saved.comment, createdAt: saved.created_at.toISOString() };
  }

  async updateDetails(user: AuthUser, input: UpdateTicketDetailsInput, ticketId: string): Promise<TicketDetail> {
    await this.database.transaction(async (client) => {
      const accessible = await client.query<{
        id: string;
        title: string;
        description: string;
        category_key: string;
        priority_key: string;
        custom_fields: Record<string, unknown>;
        state_group: string;
      }>(`
        SELECT t.id, t.title, t.description, category.key AS category_key,
          priority.key AS priority_key, t.custom_fields, status.state_group
        FROM tickets t
        JOIN ticket_categories category ON category.id = t.category_id
        JOIN ticket_priorities priority ON priority.id = t.priority_id
        JOIN ticket_statuses status ON status.id = t.status_id
        WHERE t.id = $1
          AND (
            $4::text = 'admin'
            OR ($4::text = 'agent' AND (
              t.routed_team_id = ANY($3::uuid[])
              OR t.primary_assignee_id = $2
              OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $2)
            ))
          )
        FOR UPDATE OF t
      `, [ticketId, user.id, user.teamIds, input.workspace]);
      const current = accessible.rows[0];
      if (!current) throw new NotFoundException("That ticket is unavailable.");
      if (["resolved", "closed", "cancelled"].includes(current.state_group)) {
        throw new BadRequestException("Reopen this ticket before changing its details.");
      }

      const [categoryResult, priorityResult] = await Promise.all([
        client.query<{ id: string; key: string; name: string }>(
          "SELECT id, key, name FROM ticket_categories WHERE key = $1 AND is_active = true",
          [input.categoryKey],
        ),
        client.query<{ id: string; key: string; name: string }>(
          "SELECT id, key, name FROM ticket_priorities WHERE key = $1 AND is_active = true",
          [input.priorityKey],
        ),
      ]);
      const category = categoryResult.rows[0];
      if (!category) throw new BadRequestException("That ticket category is unavailable.");
      const priority = priorityResult.rows[0];
      if (!priority) throw new BadRequestException("That ticket priority is unavailable.");

      const changes: Record<string, { from: unknown; to: unknown }> = {};
      if (current.title !== input.title) changes.title = { from: current.title, to: input.title };
      if (current.description !== input.description) changes.description = { from: current.description, to: input.description };
      if (current.category_key !== category.key) changes.category = { from: current.category_key, to: category.key };
      if (current.priority_key !== priority.key) changes.priority = { from: current.priority_key, to: priority.key };
      if (sortedFieldJson(current.custom_fields ?? {}) !== sortedFieldJson(input.customFields)) {
        changes.customFields = { from: current.custom_fields ?? {}, to: input.customFields };
      }
      if (Object.keys(changes).length === 0) return;

      // Category edits preserve the ticket's current team; transfers remain an explicit assignment action.
      await client.query(`
        UPDATE tickets
        SET title = $2, description = $3, category_id = $4, priority_id = $5,
          custom_fields = $6::jsonb, updated_at = now()
        WHERE id = $1
      `, [ticketId, input.title, input.description, category.id, priority.id, JSON.stringify(input.customFields)]);
      await client.query(`
        INSERT INTO ticket_activity (ticket_id, actor_id, event_key, details, reason, visible_to_requester)
        VALUES ($1, $2, 'ticket_details_changed', $3::jsonb, $4, false)
      `, [ticketId, user.id, JSON.stringify({ changes }), input.reason ?? null]);
    });

    return this.getForWorkspace(user, input.workspace, ticketId);
  }

  async updatePriority(user: AuthUser, workspace: WorkspaceRole, ticketId: string, priorityKey: string): Promise<TicketDetail> {
    await this.database.transaction(async (client) => {
      const currentResult = await client.query<{ priority_key: string }>(`
        SELECT priority.key AS priority_key
        FROM tickets t
        JOIN ticket_priorities priority ON priority.id=t.priority_id
        JOIN ticket_statuses status ON status.id=t.status_id
        WHERE t.id=$1 AND status.state_group NOT IN ('resolved','closed','cancelled')
          AND ($4::text='admin' OR ($4::text='agent' AND (
            t.routed_team_id=ANY($3::uuid[]) OR t.primary_assignee_id=$2
            OR EXISTS(SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id=t.id AND ca.user_id=$2)
          )))
        FOR UPDATE OF t
      `, [ticketId, user.id, user.teamIds, workspace]);
      const current = currentResult.rows[0];
      if (!current) throw new NotFoundException("That ticket is unavailable or must be reopened first.");
      const target = await client.query<{ id: string; key: string }>("SELECT id,key FROM ticket_priorities WHERE key=$1 AND is_active=true", [priorityKey]);
      const priority = target.rows[0];
      if (!priority) throw new BadRequestException("That ticket priority is unavailable.");
      if (current.priority_key === priority.key) return;
      await client.query("UPDATE tickets SET priority_id=$2,updated_at=now() WHERE id=$1", [ticketId, priority.id]);
      await client.query(`
        INSERT INTO ticket_activity(ticket_id,actor_id,event_key,details,visible_to_requester)
        VALUES($1,$2,'ticket_details_changed',$3::jsonb,false)
      `, [ticketId, user.id, JSON.stringify({ changes: { priority: { from: current.priority_key, to: priority.key } } })]);
    });
    return this.getForWorkspace(user, workspace, ticketId);
  }

  async updateStatus(user: AuthUser, input: UpdateTicketStatusInput, ticketId: string): Promise<TicketDetail> {
    await this.database.transaction(async (client) => {
      const accessible = await client.query<{ id: string; status_key: string; state_group: string }>(`
        SELECT t.id, status.key AS status_key, status.state_group
        FROM tickets t
        JOIN ticket_statuses status ON status.id = t.status_id
        WHERE t.id = $1
          AND status.state_group NOT IN ('resolved', 'closed', 'cancelled')
          AND (
            $4::text = 'admin'
            OR ($4::text = 'agent' AND (
              t.routed_team_id = ANY($3::uuid[])
              OR t.primary_assignee_id = $2
              OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $2)
            ))
          )
        FOR UPDATE OF t
      `, [ticketId, user.id, user.teamIds, input.workspace]);
      const current = accessible.rows[0];
      if (!current) throw new NotFoundException("That ticket is unavailable or must be reopened first.");

      const targetResult = await client.query<{ id: string; key: string; state_group: string }>(`
        SELECT id, key, state_group
        FROM ticket_statuses
        WHERE key = $1 AND is_active = true AND key <> 'closed'
      `, [input.statusKey]);
      const target = targetResult.rows[0];
      if (!target) throw new BadRequestException("That ticket status is unavailable.");
      if (target.key === current.status_key) return;
      if (target.state_group === "resolved" || target.state_group === "cancelled") {
        const equipment = await client.query<{ status: string }>("SELECT status FROM equipment_requests WHERE ticket_id=$1", [ticketId]);
        if (equipment.rows[0] && !["declined", "confirmed"].includes(equipment.rows[0].status)) {
          throw new BadRequestException("Complete the linked equipment request before resolving or cancelling this ticket.");
        }
      }

      await client.query(`
        UPDATE tickets
        SET status_id = $2,
          resolved_at = CASE WHEN $3 = 'resolved' THEN now() ELSE NULL END,
          cancelled_at = CASE WHEN $3 = 'cancelled' THEN now() ELSE NULL END,
          closed_at = NULL,
          updated_at = now()
        WHERE id = $1
      `, [ticketId, target.id, target.state_group]);
      if (current.state_group === "waiting" && target.state_group !== "waiting") {
        await client.query(`
          UPDATE ticket_wait_periods
          SET ended_at = now()
          WHERE ticket_id = $1 AND ended_at IS NULL
        `, [ticketId]);
      } else if (current.state_group !== "waiting" && target.state_group === "waiting") {
        await client.query(`
          INSERT INTO ticket_wait_periods (ticket_id, started_at)
          VALUES ($1, now())
        `, [ticketId]);
      }
      await client.query(`
        INSERT INTO ticket_activity (ticket_id, actor_id, event_key, details, visible_to_requester)
        VALUES ($1, $2, 'ticket_status_changed', $3::jsonb, true)
      `, [ticketId, user.id, JSON.stringify({ from: current.status_key, to: target.key })]);
    });

    return this.getForWorkspace(user, input.workspace, ticketId);
  }

  async saveAttachments(
    user: AuthUser,
    workspace: WorkspaceRole,
    ticketId: string,
    commentId: string | null,
    files: NewTicketAttachment[],
  ): Promise<TicketAttachmentView[]> {
    return this.database.transaction(async (client) => {
      const accessible = await client.query<{ id: string }>(`
        SELECT t.id
        FROM tickets t
        JOIN ticket_statuses status ON status.id = t.status_id
        WHERE t.id = $1
          AND status.state_group NOT IN ('resolved', 'closed', 'cancelled')
          AND (
            $4::text = 'admin'
            OR ($4::text = 'agent' AND (
              t.routed_team_id = ANY($3::uuid[])
              OR t.primary_assignee_id = $2
              OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $2)
            ))
            OR ($4::text = 'requester' AND (
              t.requester_id = $2
              OR EXISTS (
                SELECT 1 FROM ticket_followers tf
                WHERE tf.ticket_id = t.id AND tf.user_id = $2 AND tf.access_level = 'contributor'
              )
            ))
          )
        FOR UPDATE OF t
      `, [ticketId, user.id, user.teamIds, workspace]);
      if (!accessible.rows[0]) throw new NotFoundException("That ticket is unavailable or cannot accept attachments from this account.");

      let isInternalComment = false;
      if (commentId) {
        const comment = await client.query<{ is_internal: boolean }>(
          "SELECT is_internal FROM ticket_comments WHERE id = $1 AND ticket_id = $2",
          [commentId, ticketId],
        );
        if (!comment.rows[0]) throw new NotFoundException("That reply is unavailable.");
        isInternalComment = comment.rows[0].is_internal;
        if (workspace === "requester" && isInternalComment) throw new NotFoundException("That reply is unavailable.");
      }

      const saved: TicketAttachmentView[] = [];
      for (const file of files) {
        const inserted = await client.query<TicketAttachmentRow>(`
          INSERT INTO ticket_attachments (
            ticket_id, comment_id, uploaded_by, storage_key, original_name, content_type, size_bytes
          ) VALUES ($1, $2, $3, $4, $5, $6, $7)
          RETURNING id, comment_id, original_name, content_type, size_bytes::text, created_at
        `, [ticketId, commentId, user.id, file.storageKey, file.originalName, file.contentType, file.sizeBytes]);
        const attachment = inserted.rows[0];
        if (!attachment) throw new Error("An attachment could not be saved.");
        saved.push(this.toAttachmentView(attachment));
      }

      await client.query("UPDATE tickets SET updated_at = now() WHERE id = $1", [ticketId]);
      await client.query(`
        INSERT INTO ticket_activity (ticket_id, actor_id, event_key, details, visible_to_requester)
        VALUES ($1, $2, 'attachment_added', $3::jsonb, $4)
      `, [ticketId, user.id, JSON.stringify({ count: files.length, commentId }), !isInternalComment]);

      return saved;
    });
  }

  async findAttachmentForWorkspace(
    user: AuthUser,
    workspace: WorkspaceRole,
    ticketId: string,
    attachmentId: string,
  ): Promise<TicketAttachmentView & { storageKey: string }> {
    const result = await this.database.query<TicketAttachmentRow>(`
      SELECT attachment.id, attachment.comment_id, attachment.original_name,
        attachment.content_type, attachment.size_bytes::text, attachment.created_at,
        attachment.storage_key
      FROM ticket_attachments attachment
      JOIN tickets t ON t.id = attachment.ticket_id
      JOIN ticket_statuses status ON status.id = t.status_id
      LEFT JOIN ticket_comments comment ON comment.id = attachment.comment_id
      WHERE attachment.id = $1
        AND attachment.ticket_id = $2
        AND ($5::text <> 'requester' OR comment.id IS NULL OR comment.is_internal = false)
        AND (
          $5::text = 'admin'
          OR ($5::text = 'agent' AND (
            t.routed_team_id = ANY($4::uuid[])
            OR t.primary_assignee_id = $3
            OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $3)
          ))
          OR ($5::text = 'requester' AND (
            t.requester_id = $3
            OR EXISTS (SELECT 1 FROM ticket_followers tf WHERE tf.ticket_id = t.id AND tf.user_id = $3)
          ))
        )
    `, [attachmentId, ticketId, user.id, user.teamIds, workspace]);
    const row = result.rows[0];
    if (!row?.storage_key) throw new NotFoundException("That attachment is unavailable.");
    return { ...this.toAttachmentView(row), storageKey: row.storage_key };
  }

  async assignmentOptionsForWorkspace(user: AuthUser, workspace: WorkspaceRole, ticketId: string): Promise<TicketAssignmentOptions> {
    const accessible = await this.database.query<{ id: string }>(`
      SELECT t.id
      FROM tickets t
      WHERE t.id = $1
        AND (
          $4::text = 'admin'
          OR ($4::text = 'agent' AND (
            t.routed_team_id = ANY($3::uuid[])
            OR t.primary_assignee_id = $2
            OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $2)
          ))
        )
    `, [ticketId, user.id, user.teamIds, workspace]);
    if (!accessible.rows[0]) throw new NotFoundException("That ticket is unavailable.");

    const [teams, agents] = await Promise.all([
      this.database.query<{ id: string; key: string; name: string }>(`
        SELECT id, key, name FROM teams WHERE is_active = true ORDER BY is_default DESC, lower(name), id
      `),
      this.database.query<{
      id: string;
      display_name: string;
      team_ids: string[];
      open_ticket_count: string;
      }>(`
        SELECT user_record.id, user_record.display_name,
          COALESCE(array_agg(DISTINCT membership.team_id::text) FILTER (WHERE membership.team_id IS NOT NULL), '{}') AS team_ids,
          COUNT(DISTINCT workload.id) FILTER (WHERE workload_status.state_group NOT IN ('resolved','closed','cancelled'))::text AS open_ticket_count
        FROM users user_record
        LEFT JOIN team_memberships membership ON membership.user_id = user_record.id
        LEFT JOIN tickets workload ON workload.primary_assignee_id = user_record.id
          AND workload.routed_team_id = (SELECT routed_team_id FROM tickets WHERE id = $1)
          AND workload.merged_into_ticket_id IS NULL
        LEFT JOIN ticket_statuses workload_status ON workload_status.id = workload.status_id
        WHERE user_record.is_active = true
          AND EXISTS (
            SELECT 1 FROM user_roles user_role
            JOIN roles role_record ON role_record.id = user_role.role_id
            WHERE user_role.user_id = user_record.id
              AND role_record.permissions @> '["tickets.view_team"]'::jsonb
          )
        GROUP BY user_record.id
        ORDER BY lower(user_record.display_name), user_record.id
      `, [ticketId]),
    ]);
    return {
      teams: teams.rows,
      agents: agents.rows.map((agent) => ({
        id: agent.id,
        displayName: agent.display_name,
        teamIds: agent.team_ids,
        openTicketCount: Number(agent.open_ticket_count),
      })),
    };
  }

  async followerOptionsForWorkspace(user: AuthUser, workspace: WorkspaceRole, ticketId: string): Promise<TicketFollowerOptions> {
    const accessible = await this.database.query<{ id: string }>(`
      SELECT t.id
      FROM tickets t
      WHERE t.id = $1
        AND (
          $4::text = 'admin'
          OR ($4::text = 'agent' AND (
            t.routed_team_id = ANY($3::uuid[])
            OR t.primary_assignee_id = $2
            OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $2)
          ))
        )
    `, [ticketId, user.id, user.teamIds, workspace]);
    if (!accessible.rows[0]) throw new NotFoundException("That ticket is unavailable.");

    const requesters = await this.database.query<{ id: string; display_name: string }>(`
      SELECT user_record.id, user_record.display_name
      FROM users user_record
      JOIN user_roles user_role ON user_role.user_id = user_record.id
      JOIN roles role_record ON role_record.id = user_role.role_id AND role_record.key = 'requester'
      WHERE user_record.is_active = true
        AND user_record.id <> (SELECT requester_id FROM tickets WHERE id = $1)
      ORDER BY lower(user_record.display_name), user_record.id
      LIMIT 500
    `, [ticketId]);
    return {
      requesters: requesters.rows.map((requester) => ({ id: requester.id, displayName: requester.display_name })),
    };
  }

  async updateFollowers(user: AuthUser, input: UpdateTicketFollowersInput, ticketId: string): Promise<TicketDetail> {
    await this.database.transaction(async (client) => {
      const accessible = await client.query<{ id: string; requester_id: string }>(`
        SELECT t.id, t.requester_id
        FROM tickets t
        WHERE t.id = $1
          AND (
            $4::text = 'admin'
            OR ($4::text = 'agent' AND (
              t.routed_team_id = ANY($3::uuid[])
              OR t.primary_assignee_id = $2
              OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $2)
            ))
          )
        FOR UPDATE OF t
      `, [ticketId, user.id, user.teamIds, input.workspace]);
      const ticket = accessible.rows[0];
      if (!ticket) throw new NotFoundException("That ticket is unavailable.");

      const desiredIds = input.followers.map((follower) => follower.userId);
      const eligible = desiredIds.length > 0 ? await client.query<{ id: string; display_name: string }>(`
        SELECT user_record.id, user_record.display_name
        FROM users user_record
        WHERE user_record.id = ANY($1::uuid[])
          AND user_record.id <> $2
          AND user_record.is_active = true
          AND EXISTS (
            SELECT 1
            FROM user_roles user_role
            JOIN roles role_record ON role_record.id = user_role.role_id
            WHERE user_role.user_id = user_record.id AND role_record.key = 'requester'
          )
      `, [desiredIds, ticket.requester_id]) : { rows: [] };
      if (eligible.rows.length !== input.followers.length) {
        throw new BadRequestException("Followers must be active requester accounts, and the ticket requester is already included.");
      }

      const current = await client.query<{
        user_id: string;
        display_name: string;
        access_level: TicketFollowerAccessLevel;
      }>(`
        SELECT follower.user_id, user_record.display_name, follower.access_level
        FROM ticket_followers follower
        JOIN users user_record ON user_record.id = follower.user_id
        WHERE follower.ticket_id = $1
        FOR UPDATE OF follower
      `, [ticketId]);
      const currentById = new Map(current.rows.map((follower) => [follower.user_id, follower]));
      const requesterById = new Map(eligible.rows.map((requester) => [requester.id, requester]));
      const desiredById = new Map(input.followers.map((follower) => [follower.userId, follower]));
      const added = input.followers.filter((follower) => !currentById.has(follower.userId));
      const removed = current.rows.filter((follower) => !desiredById.has(follower.user_id));
      const changed = input.followers.filter((follower) => {
        const existing = currentById.get(follower.userId);
        return existing !== undefined && existing.access_level !== follower.accessLevel;
      });

      for (const follower of input.followers) {
        const existing = currentById.get(follower.userId);
        if (!existing) {
          await client.query(`
            INSERT INTO ticket_followers (ticket_id, user_id, access_level, added_by)
            VALUES ($1, $2, $3, $4)
          `, [ticketId, follower.userId, follower.accessLevel, user.id]);
        } else if (existing.access_level !== follower.accessLevel) {
          await client.query(`
            UPDATE ticket_followers
            SET access_level = $3
            WHERE ticket_id = $1 AND user_id = $2
          `, [ticketId, follower.userId, follower.accessLevel]);
        }
      }
      if (removed.length > 0) {
        await client.query("DELETE FROM ticket_followers WHERE ticket_id = $1 AND user_id = ANY($2::uuid[])", [ticketId, removed.map((follower) => follower.user_id)]);
      }

      if (added.length > 0 || removed.length > 0 || changed.length > 0) {
        await client.query("UPDATE tickets SET updated_at = now() WHERE id = $1", [ticketId]);
        await client.query(`
          INSERT INTO ticket_activity (ticket_id, actor_id, event_key, details, visible_to_requester)
          VALUES ($1, $2, 'ticket_followers_changed', $3::jsonb, true)
        `, [ticketId, user.id, JSON.stringify({
          added: added.map((follower) => requesterById.get(follower.userId)?.display_name ?? "Requester"),
          removed: removed.map((follower) => follower.display_name),
          accessChanged: changed.map((follower) => ({
            displayName: requesterById.get(follower.userId)?.display_name ?? currentById.get(follower.userId)?.display_name ?? "Requester",
            from: currentById.get(follower.userId)?.access_level,
            to: follower.accessLevel,
          })),
        })]);
      }
    });

    return this.getForWorkspace(user, input.workspace, ticketId);
  }

  async claim(user: AuthUser, ticketId: string): Promise<TicketAssignmentView> {
    return this.database.transaction(async (client) => {
      const result = await client.query<{
        id: string;
        primary_assignee_id: string | null;
        state_group: string;
      }>(`
        SELECT t.id, t.primary_assignee_id, status.state_group
        FROM tickets t
        JOIN ticket_statuses status ON status.id = t.status_id
        WHERE t.id = $1 AND t.routed_team_id = ANY($2::uuid[])
        FOR UPDATE OF t
      `, [ticketId, user.teamIds]);
      const ticket = result.rows[0];
      if (!ticket) throw new NotFoundException("That ticket is unavailable.");
      if (["resolved", "closed", "cancelled"].includes(ticket.state_group)) {
        throw new BadRequestException("Reopen this ticket before claiming it.");
      }
      if (ticket.primary_assignee_id && ticket.primary_assignee_id !== user.id) {
        throw new ConflictException("This ticket has already been claimed by another agent.");
      }

      if (!ticket.primary_assignee_id) {
        await client.query("UPDATE tickets SET primary_assignee_id = $2, updated_at = now() WHERE id = $1", [ticketId, user.id]);
        await client.query("DELETE FROM ticket_co_assignees WHERE ticket_id = $1 AND user_id = $2", [ticketId, user.id]);
        await client.query(`
          INSERT INTO ticket_activity (ticket_id, actor_id, event_key, details, visible_to_requester)
          VALUES ($1, $2, 'ticket_claimed', $3::jsonb, true)
        `, [ticketId, user.id, JSON.stringify({ assigneeId: user.id })]);
      }

      return this.readAssignmentView(client, ticketId);
    });
  }

  async updateAssignment(
    user: AuthUser,
    input: UpdateTicketAssignmentInput,
    ticketId: string,
  ): Promise<TicketAssignmentView> {
    return this.database.transaction(async (client) => {
      const result = await client.query<{
        id: string;
        primary_assignee_id: string | null;
        routed_team_id: string;
        state_group: string;
      }>(`
        SELECT t.id, t.primary_assignee_id, t.routed_team_id, status.state_group
        FROM tickets t
        JOIN ticket_statuses status ON status.id = t.status_id
        WHERE t.id = $1
          AND (
            $4::text = 'admin'
            OR ($4::text = 'agent' AND (
              t.routed_team_id = ANY($3::uuid[])
              OR t.primary_assignee_id = $2
              OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $2)
            ))
          )
        FOR UPDATE OF t
      `, [ticketId, user.id, user.teamIds, input.workspace]);
      const ticket = result.rows[0];
      if (!ticket) throw new NotFoundException("That ticket is unavailable.");
      if (["resolved", "closed", "cancelled"].includes(ticket.state_group)) {
        throw new BadRequestException("Reopen this ticket before changing its assignment.");
      }

      const targetTeam = await client.query<{ id: string }>("SELECT id FROM teams WHERE id = $1 AND is_active = true", [input.teamId]);
      if (!targetTeam.rows[0]) throw new BadRequestException("Choose an active team for this ticket.");
      if (input.primaryAssigneeId) {
        const primary = await client.query<{ id: string }>(`
          SELECT user_record.id
          FROM users user_record
          JOIN team_memberships membership ON membership.user_id = user_record.id
          WHERE user_record.id = $1
            AND user_record.is_active = true
            AND membership.team_id = $2
            AND EXISTS (
              SELECT 1 FROM user_roles user_role
              JOIN roles role_record ON role_record.id = user_role.role_id
              WHERE user_role.user_id = user_record.id
                AND role_record.permissions @> '["tickets.view_team"]'::jsonb
            )
        `, [input.primaryAssigneeId, input.teamId]);
        if (!primary.rows[0]) throw new BadRequestException("The primary assignee must be an active agent on this ticket's team.");
      }

      const coAssigneeIds = [...input.coAssigneeIds];
      if (input.keepPreviousPrimaryAsCoAssignee
        && ticket.primary_assignee_id
        && ticket.primary_assignee_id !== input.primaryAssigneeId
        && !coAssigneeIds.includes(ticket.primary_assignee_id)) {
        coAssigneeIds.push(ticket.primary_assignee_id);
      }
      if (coAssigneeIds.length > 20) throw new BadRequestException("Choose no more than 20 co-assignees.");
      if (input.primaryAssigneeId && coAssigneeIds.includes(input.primaryAssigneeId)) {
        throw new BadRequestException("The primary assignee cannot also be a co-assignee.");
      }
      if (coAssigneeIds.length > 0) {
        const coAssignees = await client.query<{ id: string }>(`
          SELECT user_record.id
          FROM users user_record
          WHERE user_record.is_active = true
            AND user_record.id = ANY($1::uuid[])
            AND EXISTS (
              SELECT 1 FROM user_roles user_role
              JOIN roles role_record ON role_record.id = user_role.role_id
              WHERE user_role.user_id = user_record.id
                AND role_record.permissions @> '["tickets.view_team"]'::jsonb
            )
        `, [coAssigneeIds]);
        if (coAssignees.rows.length !== coAssigneeIds.length) {
          throw new BadRequestException("Every co-assignee must be an active agent.");
        }
      }

      await client.query("UPDATE tickets SET primary_assignee_id = $2, routed_team_id = $3, updated_at = now() WHERE id = $1", [
        ticketId,
        input.primaryAssigneeId,
        input.teamId,
      ]);
      await client.query(`
        DELETE FROM ticket_co_assignees
        WHERE ticket_id = $1 AND NOT (user_id = ANY($2::uuid[]))
      `, [ticketId, coAssigneeIds]);
      if (coAssigneeIds.length > 0) {
        await client.query(`
          INSERT INTO ticket_co_assignees (ticket_id, user_id)
          SELECT $1, selected.user_id FROM unnest($2::uuid[]) AS selected(user_id)
          ON CONFLICT (ticket_id, user_id) DO NOTHING
        `, [ticketId, coAssigneeIds]);
      }
      await client.query(`
        INSERT INTO ticket_activity (ticket_id, actor_id, event_key, details, visible_to_requester)
        VALUES ($1, $2, 'ticket_assignment_changed', $3::jsonb, true)
      `, [ticketId, user.id, JSON.stringify({
        previousPrimaryAssigneeId: ticket.primary_assignee_id,
        previousTeamId: ticket.routed_team_id,
        teamId: input.teamId,
        primaryAssigneeId: input.primaryAssigneeId,
        coAssigneeIds,
      })]);

      return this.readAssignmentView(client, ticketId);
    });
  }

  private async readAssignmentView(
    client: { query<T>(sql: string, values?: unknown[]): Promise<{ rows: T[] }> },
    ticketId: string,
  ): Promise<TicketAssignmentView> {
    const primary = await client.query<{ team_id: string; team_name: string; assignee_id: string | null; assignee_name: string | null }>(`
      SELECT ticket.routed_team_id AS team_id, team.name AS team_name,
        ticket.primary_assignee_id AS assignee_id, user_record.display_name AS assignee_name
      FROM tickets ticket
      LEFT JOIN users user_record ON user_record.id = ticket.primary_assignee_id
      JOIN teams team ON team.id = ticket.routed_team_id
      WHERE ticket.id = $1
    `, [ticketId]);
    const coAssignees = await client.query<{ id: string; display_name: string }>(`
      SELECT user_record.id, user_record.display_name
      FROM ticket_co_assignees co_assignee
      JOIN users user_record ON user_record.id = co_assignee.user_id
      WHERE co_assignee.ticket_id = $1
      ORDER BY lower(user_record.display_name), user_record.id
    `, [ticketId]);
    return {
      teamId: primary.rows[0]?.team_id ?? "",
      teamName: primary.rows[0]?.team_name ?? "",
      assigneeId: primary.rows[0]?.assignee_id ?? null,
      assigneeName: primary.rows[0]?.assignee_name ?? null,
      coAssignees: coAssignees.rows.map((assignee) => ({ id: assignee.id, displayName: assignee.display_name })),
    };
  }

  async create(user: AuthUser, input: CreateTicketInput): Promise<TicketView> {
    return this.database.transaction(async (client) => {
      const categoryResult = await client.query<{
        id: string;
        key: string;
        name: string;
        default_team_id: string;
        team_key: string;
        team_name: string;
      }>(`
        SELECT category.id, category.key, category.name, category.default_team_id, team.key AS team_key, team.name AS team_name
        FROM ticket_categories category
        JOIN teams team ON team.id = category.default_team_id
        WHERE category.key = $1 AND category.is_active = true
      `, [input.categoryKey]);
      const category = categoryResult.rows[0];
      if (!category) throw new BadRequestException("That ticket category is unavailable.");

      const priorityResult = await client.query<{ id: string; key: string; name: string }>(
        "SELECT id, key, name FROM ticket_priorities WHERE key = $1 AND is_active = true",
        [input.priorityKey],
      );
      const priority = priorityResult.rows[0];
      if (!priority) throw new BadRequestException("That ticket priority is unavailable.");

      const statusResult = await client.query<{ id: string; key: string; name: string; state_group: string }>(
        "SELECT id, key, name, state_group FROM ticket_statuses WHERE key = 'new' AND is_active = true",
      );
      const status = statusResult.rows[0];
      if (!status) throw new BadRequestException("The default ticket status is unavailable.");

      const inserted = await client.query<{
        id: string;
        ticket_number: string;
        created_at: Date;
        updated_at: Date;
      }>(`
        INSERT INTO tickets (
          title, description, requester_id, category_id, priority_id, status_id,
          routed_team_id, custom_fields
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
        RETURNING id, ticket_number::text, created_at, updated_at
      `, [input.title, input.description, user.id, category.id, priority.id, status.id, category.default_team_id, JSON.stringify(input.customFields)]);
      const ticket = inserted.rows[0];
      if (!ticket) throw new Error("The ticket could not be created.");

      await client.query(`
        INSERT INTO ticket_activity (ticket_id, actor_id, event_key, details, visible_to_requester)
        VALUES ($1, $2, 'ticket_created', $3::jsonb, true)
      `, [ticket.id, user.id, JSON.stringify({ categoryKey: category.key, priorityKey: priority.key })]);

      return {
        id: ticket.id,
        ticketNumber: ticket.ticket_number,
        title: input.title,
        description: input.description,
        requesterId: user.id,
        requesterName: user.displayName,
        categoryKey: category.key,
        categoryName: category.name,
        priorityKey: priority.key,
        priorityName: priority.name,
        statusKey: status.key,
        statusName: status.name,
        statusGroup: status.state_group,
        teamKey: category.team_key,
        teamId: category.default_team_id,
        teamName: category.team_name,
        assigneeId: null,
        assigneeName: null,
        isPrimaryAssignee: false,
        isFollowing: false,
        isCoAssignee: false,
        customFields: input.customFields,
        createdAt: ticket.created_at.toISOString(),
        updatedAt: ticket.updated_at.toISOString(),
      };
    });
  }

  async addComment(user: AuthUser, input: AddCommentInput, ticketId: string): Promise<TicketCommentView> {
    return this.database.transaction(async (client) => {
      const accessible = await client.query<{ id: string }>(`
        SELECT t.id
        FROM tickets t
        JOIN ticket_statuses status ON status.id = t.status_id
        WHERE t.id = $1
          AND status.state_group NOT IN ('resolved', 'closed', 'cancelled')
          AND (
            $4::text = 'admin'
            OR ($4::text = 'agent' AND (
              t.routed_team_id = ANY($3::uuid[])
              OR t.primary_assignee_id = $2
              OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $2)
            ))
            OR ($4::text = 'requester' AND (
              t.requester_id = $2
              OR EXISTS (
                SELECT 1 FROM ticket_followers tf
                WHERE tf.ticket_id = t.id AND tf.user_id = $2 AND tf.access_level = 'contributor'
              )
            ))
          )
        FOR UPDATE OF t
      `, [ticketId, user.id, user.teamIds, input.workspace]);
      if (!accessible.rows[0]) throw new NotFoundException("That ticket is unavailable or cannot accept a reply from this account.");

      const inserted = await client.query<{
        id: string;
        created_at: Date;
      }>(`
        INSERT INTO ticket_comments (ticket_id, author_id, body, is_internal)
        VALUES ($1, $2, $3, $4)
        RETURNING id, created_at
      `, [ticketId, user.id, input.body, input.isInternal]);
      const comment = inserted.rows[0];
      if (!comment) throw new Error("The reply could not be saved.");

      await client.query(`
        UPDATE tickets
        SET updated_at = now(),
          first_response_at = CASE WHEN $2::boolean THEN COALESCE(first_response_at, $3) ELSE first_response_at END
        WHERE id = $1
      `, [ticketId, input.workspace !== "requester" && !input.isInternal, comment.created_at]);
      await client.query(`
        INSERT INTO ticket_activity (ticket_id, actor_id, event_key, details, visible_to_requester)
        VALUES ($1, $2, $3, $4::jsonb, $5)
      `, [ticketId, user.id, input.isInternal ? "internal_note_added" : "reply_added", JSON.stringify({ commentId: comment.id }), !input.isInternal]);

      return {
        id: comment.id,
        authorId: user.id,
        authorName: user.displayName,
        body: input.body,
        isInternal: input.isInternal,
        createdAt: comment.created_at.toISOString(),
      };
    });
  }

  async reopen(user: AuthUser, workspace: WorkspaceRole, ticketId: string): Promise<TicketDetail> {
    await this.database.transaction(async (client) => {
      const accessible = await client.query<{ id: string; state_group: string; closed_at: Date | null }>(`
        SELECT t.id, status.state_group, t.closed_at
        FROM tickets t
        JOIN ticket_statuses status ON status.id = t.status_id
        WHERE t.id = $1
          AND (
            $4::text = 'admin'
            OR ($4::text = 'agent' AND (
              t.routed_team_id = ANY($3::uuid[])
              OR t.primary_assignee_id = $2
              OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $2)
            ))
            OR ($4::text = 'requester' AND t.requester_id = $2)
          )
        FOR UPDATE OF t
      `, [ticketId, user.id, user.teamIds, workspace]);
      const ticket = accessible.rows[0];
      if (!ticket) throw new NotFoundException("That ticket is unavailable.");
      const equipment = await client.query<{ id: string }>("SELECT id FROM equipment_requests WHERE ticket_id=$1", [ticketId]);
      if (equipment.rows[0]) throw new BadRequestException("Submit a new equipment request instead of reopening this completed request.");

      const canRequesterReopen = workspace === "requester"
        && (ticket.state_group === "resolved" || ticket.state_group === "cancelled")
        && ticket.closed_at === null;
      const canStaffReopen = workspace !== "requester"
        && (ticket.state_group === "resolved" || ticket.state_group === "cancelled" || ticket.state_group === "closed");
      if (!canRequesterReopen && !canStaffReopen) {
        throw new BadRequestException(workspace === "requester"
          ? "This ticket can no longer be reopened. Submit a new request for more help."
          : "Only resolved, cancelled, or closed tickets can be reopened.");
      }

      const activeStatus = await client.query<{ id: string }>(
        "SELECT id FROM ticket_statuses WHERE key = 'in_progress' AND is_active = true",
      );
      const statusId = activeStatus.rows[0]?.id;
      if (!statusId) throw new BadRequestException("The active ticket status is unavailable.");

      await client.query(`
        UPDATE tickets
        SET status_id = $2, resolved_at = NULL, cancelled_at = NULL, closed_at = NULL, updated_at = now()
        WHERE id = $1
      `, [ticketId, statusId]);
      await client.query(`
        INSERT INTO ticket_activity (ticket_id, actor_id, event_key, details, visible_to_requester)
        VALUES ($1, $2, 'ticket_reopened', $3::jsonb, true)
      `, [ticketId, user.id, JSON.stringify({ previousStatus: ticket.state_group })]);
    });

    return this.getForWorkspace(user, workspace, ticketId);
  }

  private toView(row: TicketRow): TicketView {
    return {
      id: row.id,
      ticketNumber: row.ticket_number,
      title: row.title,
      description: row.description,
      requesterId: row.requester_id,
      requesterName: row.requester_name,
      categoryKey: row.category_key,
      categoryName: row.category_name,
      priorityKey: row.priority_key,
      priorityName: row.priority_name,
      statusKey: row.status_key,
      statusName: row.status_name,
      statusGroup: row.status_group,
      teamKey: row.team_key,
      teamId: row.team_id,
      teamName: row.team_name,
      assigneeId: row.assignee_id,
      assigneeName: row.assignee_name,
      isPrimaryAssignee: row.is_primary_assignee,
      isFollowing: row.is_following,
      isCoAssignee: row.is_co_assignee,
      customFields: row.custom_fields ?? {},
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  private toCommentView(comment: {
    id: string;
    author_id: string;
    author_name: string;
    body: string;
    is_internal: boolean;
    created_at: Date;
    origin_ticket_number?: string | null;
  }): TicketCommentView {
    return {
      id: comment.id,
      authorId: comment.author_id,
      authorName: comment.author_name,
      body: comment.body,
      isInternal: comment.is_internal,
      createdAt: comment.created_at.toISOString(),
      originTicketNumber: comment.origin_ticket_number ?? null,
    };
  }

  private toAttachmentView(attachment: TicketAttachmentRow): TicketAttachmentView {
    return {
      id: attachment.id,
      commentId: attachment.comment_id,
      originalName: attachment.original_name,
      contentType: attachment.content_type,
      sizeBytes: Number(attachment.size_bytes),
      createdAt: attachment.created_at.toISOString(),
      originTicketNumber: attachment.origin_ticket_number ?? null,
    };
  }
}

function sortedFieldJson(fields: Record<string, unknown>): string {
  return JSON.stringify(Object.fromEntries(Object.entries(fields).sort(([left], [right]) => left.localeCompare(right))));
}
