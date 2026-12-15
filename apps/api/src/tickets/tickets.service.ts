import { DatabaseService } from "../database/database.service.js";
import { slaStateForTicket } from "../settings/sla-calendar.js";
import { AutomationService } from "./automation.service.js";
import { BadRequestException, ForbiddenException, Injectable, Optional } from "@nestjs/common";
import type { AuthUser } from "../auth/auth.types.js";
import { canUseWorkspace, hasPermission, PERMISSION_CATALOG, type PermissionKey } from "../auth/permissions.js";
import { TicketsRepository } from "./tickets.repository.js";
import { TicketNotificationsService } from "./ticket-notifications.service.js";
import { OrganizationFormsService } from "../forms/organization-forms.service.js";
import { OrganizationSettingsService } from "../settings/organization-settings.service.js";
import type { AddCommentInput, BulkUpdateTicketInput, BulkUpdateTicketStatusInput, CreateTicketInput, SubmitTicketFeedbackInput, TicketAssignmentOptions, TicketAssignmentView, TicketDetail, TicketFollowerOptions, TicketView, UpdateTicketAssignmentInput, UpdateTicketDetailsInput, UpdateTicketFollowersInput, UpdateTicketStatusInput, WorkspaceRole } from "./ticket.types.js";

@Injectable()
export class TicketsService {
  constructor(
    private readonly tickets: TicketsRepository,
    private readonly forms: OrganizationFormsService,
    @Optional() private readonly notifications?: TicketNotificationsService,
    @Optional() private readonly settings?: OrganizationSettingsService,
    @Optional() private readonly automation?: AutomationService,
    @Optional() private readonly database?: DatabaseService,
  ) {}

  list(user: AuthUser, workspace: WorkspaceRole, limit = 200, offset = 0): Promise<TicketView[]> {
    this.requireRole(user, workspace);
    return this.tickets.listForWorkspace(user, workspace, limit, offset);
  }

  async page(user:AuthUser,workspace:WorkspaceRole,limit:number,offset:number,filter:{priorities:string[];statuses:string[];teams:string[];assignee:string;scope:string;overdue:boolean}){
    this.requireRole(user,workspace);
    let overdueIds:string[]|null=null;
    if(filter.overdue){
      overdueIds=[];
      if(this.database && this.settings && workspace!=='requester'){
        const {sla,businessCalendar}=await this.settings.get();
        if(sla.enabled){
          const rows=(await this.database.query<{id:string;created_at:Date;first_response_at:Date|null;periods:Array<{startedAt:string;endedAt:string|null}>}>(`
            SELECT t.id,t.created_at,t.first_response_at,COALESCE(jsonb_agg(jsonb_build_object('startedAt',w.started_at,'endedAt',w.ended_at))
              FILTER(WHERE w.id IS NOT NULL),'[]') AS periods FROM tickets t JOIN ticket_statuses s ON s.id=t.status_id
            LEFT JOIN ticket_wait_periods w ON w.ticket_id=t.id WHERE t.merged_into_ticket_id IS NULL
              AND s.state_group NOT IN ('resolved','closed','cancelled')
              AND ($1::text='admin' OR t.routed_team_id=ANY($2::uuid[]) OR t.primary_assignee_id=$3
                OR EXISTS(SELECT 1 FROM ticket_co_assignees c WHERE c.ticket_id=t.id AND c.user_id=$3))
            GROUP BY t.id
          `,[workspace,user.teamIds,user.id])).rows;
          const now=new Date();
          overdueIds=rows.filter(r=>{const state=slaStateForTicket(r.created_at,r.first_response_at,now,sla,businessCalendar,
            r.periods.map(p=>({startedAt:new Date(p.startedAt),endedAt:p.endedAt?new Date(p.endedAt):null})));
            return state.response==='breached'||state.resolution==='breached';}).map(r=>r.id);
        }
      }
    }
    return this.tickets.pageForWorkspace(user,workspace,limit,offset,{...filter,overdueIds});
  }

  search(user: AuthUser, workspace: WorkspaceRole, query: string): Promise<TicketView[]> {
    this.requireRole(user, workspace);
    return this.tickets.searchForWorkspace(user, workspace, query);
  }

  get(user: AuthUser, workspace: WorkspaceRole, ticketId: string): Promise<TicketDetail> {
    this.requireRole(user, workspace);
    return this.tickets.getForWorkspace(user, workspace, ticketId).then(async (ticket) => ({
      ...ticket,
      satisfactionEnabled: (await this.settings?.get())?.satisfaction.enabled ?? false,
    }));
  }

  async submitFeedback(user: AuthUser, ticketId: string, input: SubmitTicketFeedbackInput) {
    this.requireRole(user, "requester");
    if (!(await this.settings?.get())?.satisfaction.enabled) {
      throw new BadRequestException("Satisfaction feedback is not enabled for this organization.");
    }
    return this.tickets.submitFeedback(user, ticketId, input);
  }

  async create(user: AuthUser, input: CreateTicketInput): Promise<TicketView> {
    this.requireRole(user, input.workspace);
    this.requirePermission(user, "tickets.create");
    if (input.workspace === "agent") {
      throw new ForbiddenException("Switch to your requester workspace to create a ticket.");
    }
    const customFields = await this.forms.validateTicketFields(input.categoryKey, input.customFields);
    const ticket = await this.tickets.create(user, { ...input, customFields });
    await this.automation?.apply(ticket.id);
    const routedTicket = this.automation ? await this.tickets.getForWorkspace(user, input.workspace, ticket.id) : ticket;
    await this.notifications?.ticketCreated(routedTicket, user.email);
    return routedTicket;
  }

  async addComment(user: AuthUser, input: AddCommentInput, ticketId: string) {
    this.requireRole(user, input.workspace);
    if (input.workspace === "requester" && input.isInternal) {
      throw new ForbiddenException("Requesters cannot add internal notes.");
    }
    if (input.isInternal) {
      this.requirePermission(user, "tickets.internal_note");
    } else if (input.workspace === "requester") {
      const isContributor = await this.tickets.isContributorFollower(user.id, ticketId);
      if ((!hasPermission(user, "tickets.reply") && !isContributor)
        || !await this.tickets.canWriteInRequesterWorkspace(user.id, ticketId)) {
        throw new ForbiddenException("You do not have permission to reply in the requester workspace.");
      }
    } else {
      this.requirePermission(user, "tickets.reply");
    }
    const comment = await this.tickets.addComment(user, input, ticketId);
    await this.notifications?.publicReplyAdded(ticketId, user, input.workspace, comment);
    return comment;
  }

  reopen(user: AuthUser, workspace: WorkspaceRole, ticketId: string): Promise<TicketDetail> {
    this.requireRole(user, workspace);
    this.requirePermission(user, "tickets.reopen");
    return this.tickets.reopen(user, workspace, ticketId);
  }

  assignmentOptions(user: AuthUser, workspace: WorkspaceRole, ticketId: string): Promise<TicketAssignmentOptions> {
    this.requireRole(user, workspace);
    if (workspace === "requester") throw new ForbiddenException("Only agents and admins can manage ticket assignments.");
    this.requirePermission(user, "tickets.assign");
    return this.tickets.assignmentOptionsForWorkspace(user, workspace, ticketId);
  }

  claim(user: AuthUser, workspace: WorkspaceRole, ticketId: string): Promise<TicketAssignmentView> {
    this.requireRole(user, workspace);
    if (workspace !== "agent") throw new ForbiddenException("Switch to your agent workspace to claim a ticket.");
    this.requirePermission(user, "tickets.claim");
    return this.tickets.claim(user, ticketId).then(async (assignment) => {
      await this.notifications?.ticketAssigned(ticketId);
      return assignment;
    });
  }

  updateAssignment(user: AuthUser, input: UpdateTicketAssignmentInput, ticketId: string): Promise<TicketAssignmentView> {
    this.requireRole(user, input.workspace);
    if (input.workspace === "requester") throw new ForbiddenException("Only agents and admins can manage ticket assignments.");
    this.requirePermission(user, "tickets.assign");
    return this.tickets.updateAssignment(user, input, ticketId).then(async (assignment) => {
      await this.notifications?.ticketAssigned(ticketId);
      return assignment;
    });
  }

  updateDetails(user: AuthUser, input: UpdateTicketDetailsInput, ticketId: string): Promise<TicketDetail> {
    this.requireRole(user, input.workspace);
    if (input.workspace === "requester") throw new ForbiddenException("Only agents and admins can edit ticket details.");
    this.requirePermission(user, "tickets.edit");
    return this.forms.validateTicketFields(input.categoryKey, input.customFields)
      .then((customFields) => this.tickets.updateDetails(user, { ...input, customFields }, ticketId));
  }

  async updateStatus(user: AuthUser, input: UpdateTicketStatusInput, ticketId: string): Promise<TicketDetail> {
    this.requireRole(user, input.workspace);
    if (input.workspace === "requester") throw new ForbiddenException("Only agents and admins can change ticket status.");
    this.requirePermission(user, "tickets.change_status");
    const ticket = await this.tickets.updateStatus(user, input, ticketId);
    if (ticket.statusGroup === "resolved") await this.notifications?.ticketResolved(ticket);
    return ticket;
  }

  async updateBulkStatus(user: AuthUser, input: BulkUpdateTicketStatusInput): Promise<{ updatedIds: string[]; failedIds: string[] }> {
    this.requireRole(user, input.workspace);
    if (input.workspace === "requester") throw new ForbiddenException("Only agents and admins can change ticket status.");
    this.requirePermission(user, "tickets.change_status");
    const updatedIds: string[] = [];
    const failedIds: string[] = [];
    for (const ticketId of input.ticketIds) {
      try {
        await this.updateStatus(user, { workspace: input.workspace, statusKey: input.statusKey }, ticketId);
        updatedIds.push(ticketId);
      } catch {
        failedIds.push(ticketId);
      }
    }
    return { updatedIds, failedIds };
  }

  async updateBulk(user: AuthUser, input: BulkUpdateTicketInput): Promise<{ updatedIds: string[]; failedIds: string[] }> {
    this.requireRole(user, input.workspace);
    if (input.workspace === "requester") throw new ForbiddenException("Only agents and admins can update multiple tickets.");
    const permission = input.action === "status" ? "tickets.change_status" : input.action === "priority" ? "tickets.edit" : "tickets.assign";
    this.requirePermission(user, permission);
    const updatedIds: string[] = [];
    const failedIds: string[] = [];
    for (const ticketId of input.ticketIds) {
      try {
        if (input.action === "status") {
          await this.updateStatus(user, { workspace: input.workspace, statusKey: input.statusKey! }, ticketId);
        } else if (input.action === "priority") {
          await this.tickets.updatePriority(user, input.workspace, ticketId, input.priorityKey!);
        } else {
          const current = await this.tickets.getForWorkspace(user, input.workspace, ticketId);
          await this.updateAssignment(user, {
            workspace: input.workspace, teamId: input.teamId!, primaryAssigneeId: input.primaryAssigneeId!,
            coAssigneeIds: current.coAssignees.map((person) => person.id).filter((personId) => personId !== input.primaryAssigneeId), keepPreviousPrimaryAsCoAssignee: false,
          }, ticketId);
        }
        updatedIds.push(ticketId);
      } catch {
        failedIds.push(ticketId);
      }
    }
    return { updatedIds, failedIds };
  }

  followerOptions(user: AuthUser, workspace: WorkspaceRole, ticketId: string): Promise<TicketFollowerOptions> {
    this.requireRole(user, workspace);
    if (workspace === "requester") throw new ForbiddenException("Only agents and admins can manage ticket followers.");
    this.requirePermission(user, "tickets.manage_followers");
    return this.tickets.followerOptionsForWorkspace(user, workspace, ticketId);
  }

  updateFollowers(user: AuthUser, input: UpdateTicketFollowersInput, ticketId: string): Promise<TicketDetail> {
    this.requireRole(user, input.workspace);
    if (input.workspace === "requester") throw new ForbiddenException("Only agents and admins can manage ticket followers.");
    this.requirePermission(user, "tickets.manage_followers");
    return this.tickets.updateFollowers(user, input, ticketId);
  }

  private requireRole(user: AuthUser, workspace: WorkspaceRole): void {
    if (!canUseWorkspace(user, workspace)) {
      throw new ForbiddenException(`The ${workspace} workspace is not available to this account.`);
    }
  }

  private requirePermission(user: AuthUser, permission: PermissionKey): void {
    if (!hasPermission(user, permission)) {
      const label = PERMISSION_CATALOG.find((item) => item.key === permission)?.label ?? permission;
      throw new ForbiddenException(`You do not have permission to ${label.toLowerCase()}.`);
    }
  }
}
