import "reflect-metadata";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Pool } from "pg";
import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";

const configuredDatabaseUrl = process.env.HELPDESK_TEST_DATABASE_URL;

test("PostgreSQL migrations, ticket visibility, and assignment persistence flow", {
  skip: configuredDatabaseUrl
    ? false
    : "Set HELPDESK_TEST_DATABASE_URL to a disposable PostgreSQL database that permits CREATE/DROP SCHEMA.",
}, async () => {
  if (!configuredDatabaseUrl) throw new Error("PostgreSQL integration database URL is missing.");

  const schema = `helpdesk_it_${randomUUID().replaceAll("-", "")}`;
  const schemaPool = new Pool({ connectionString: configuredDatabaseUrl });
  const attachmentRoot = await mkdtemp(join(tmpdir(), "helpdesk-postgres-"));
  const priorEnvironment = new Map<string, string | undefined>();
  const setEnvironment = (key: string, value: string): void => {
    priorEnvironment.set(key, process.env[key]);
    process.env[key] = value;
  };
  const restoreEnvironment = (): void => {
    for (const [key, value] of priorEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };

  let database: InstanceType<typeof import("../src/database/database.service.js").DatabaseService> | undefined;

  try {
    await schemaPool.query(`CREATE SCHEMA "${schema}"`);

    const isolatedUrl = new URL(configuredDatabaseUrl);
    isolatedUrl.searchParams.set("options", `-c search_path=${schema},public`);
    setEnvironment("DATABASE_URL", isolatedUrl.toString());
    setEnvironment("SETUP_TOKEN", randomBytes(32).toString("hex"));
    setEnvironment("ATTACHMENT_STORAGE_DIR", attachmentRoot);
    setEnvironment("ATTACHMENT_ALLOWED_TYPES", "text/plain");

    const [databaseModule, authModule, userModule, ticketRepositoryModule, ticketServiceModule, attachmentModule, formsModule, validationModule] = await Promise.all([
      import("../src/database/database.service.js"),
      import("../src/auth/auth.service.js"),
      import("../src/auth/user.repository.js"),
      import("../src/tickets/tickets.repository.js"),
      import("../src/tickets/tickets.service.js"),
      import("../src/tickets/attachments.service.js"),
      import("../src/forms/organization-forms.service.js"),
      import("../src/tickets/ticket.validation.js"),
    ]);

    database = new databaseModule.DatabaseService();
    await database.onModuleInit();
    assert.equal(await database.isReady(), true);

    const users = new userModule.UserRepository(database);
    const passwordHasher = {
      hash: async (password: string) => `integration-hash:${password}`,
      verify: async () => true,
    };
    const auth = new authModule.AuthService(database, users, passwordHasher as never);
    assert.deepEqual(await auth.setupStatus(), { required: true, available: true });

    const administrator = await auth.bootstrap({
      organizationName: "Integration Test Organization",
      email: "admin@example.test",
      displayName: "Test Admin",
      password: "integration-password-123",
    }, process.env.SETUP_TOKEN!);
    assert.deepEqual(await auth.setupStatus(), { required: false, available: false });

    const requester = await createAccount(database, users, "requester@example.test", "Requester", "requester", false);
    const unrelatedRequester = await createAccount(database, users, "unrelated@example.test", "Unrelated", "requester", false);
    const agent = await createAccount(database, users, "agent@example.test", "Team Agent", "agent", true);

    const migrations = await database.query<{ migration_id: string }>(
      "SELECT migration_id FROM helpdesk_schema_migrations ORDER BY migration_id",
    );
    const migrationFiles = (await readdir(join(process.cwd(), "migrations")))
      .filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/i.test(file))
      .sort();
    assert.deepEqual(migrations.rows.map((row) => row.migration_id), migrationFiles);
    assert.ok(migrations.rows.some((row) => row.migration_id === "011_account_invitations.sql"));
    assert.ok(migrations.rows.some((row) => row.migration_id === "012_password_reset_tokens.sql"));
    assert.ok(migrations.rows.some((row) => row.migration_id === "013_saved_replies.sql"));
    assert.ok(migrations.rows.some((row) => row.migration_id === "014_authenticator_mfa.sql"));
    assert.ok(migrations.rows.some((row) => row.migration_id === "016_saved_reply_scopes.sql"));
    assert.ok(migrations.rows.some((row) => row.migration_id === "017_device_theme_preference.sql"));
    assert.ok(migrations.rows.some((row) => row.migration_id === "018_user_saved_views.sql"));
    assert.ok(migrations.rows.some((row) => row.migration_id === "019_user_profile_image.sql"));
    await database.query("SELECT id, email, display_name, role_keys, token_hash, expires_at FROM account_invitations LIMIT 0");
    await database.query("SELECT id, user_id, token_hash, expires_at, used_at FROM password_reset_tokens LIMIT 0");
    await database.query("SELECT id, name, body, created_by, owner_id, visibility, updated_at FROM saved_replies LIMIT 0");
    await database.query("SELECT user_id, secret, confirmed, pending_secret, last_used_step FROM user_mfa_authenticators LIMIT 0");
    await database.query("SELECT user_id, code_hash FROM user_mfa_recovery_codes LIMIT 0");
    await database.query("SELECT id, user_id, attempted_at FROM user_mfa_failures LIMIT 0");
    await database.query("SELECT theme_preference, saved_views, avatar_data FROM users LIMIT 0");

    const ticketsRepository = new ticketRepositoryModule.TicketsRepository(database);
    const forms = new formsModule.OrganizationFormsService(database);
    const tickets = new ticketServiceModule.TicketsService(ticketsRepository, forms);
    const attachments = new attachmentModule.AttachmentsService(ticketsRepository);
    await attachments.onModuleInit();
    const savedReplyModule = await import("../src/tickets/saved-replies.service.js");
    const savedReplies = new savedReplyModule.SavedRepliesService(database);
    const savedViewsModule = await import("../src/settings/saved-views.service.js");
    const savedViews = new savedViewsModule.SavedViewsService(database);
    const organizationView = { id: "integration-high-priority", name: "Integration high priority", color: "#5796bf", priorityKeys: ["high", "urgent"] };
    const organizationViewsResult = await savedViews.update(administrator, { scope: "organization", savedViews: [organizationView] });
    assert.deepEqual(organizationViewsResult.organizationSavedViews, [organizationView]);
    const personalView = { id: "agent-follow-up", name: "My follow-up", color: "#b06ae0", priorityKeys: ["normal"] };
    const personalViewsResult = await savedViews.update(agent, {
      scope: "personal",
      disabledOrganizationViewIds: [organizationView.id],
      customViews: [personalView],
    });
    assert.deepEqual(personalViewsResult.savedViews, [personalView]);
    assert.equal(personalViewsResult.isPersonalized, true);

    await database.query("UPDATE users SET theme_preference = 'device', avatar_data = $1 WHERE id = $2", [
      "data:image/png;base64,iVBORw0KGgo=",
      agent.id,
    ]);
    const updatedProfile = await users.findActiveById(agent.id);
    assert.equal(updatedProfile?.themePreference, "device");
    assert.equal(updatedProfile?.avatarDataUrl, "data:image/png;base64,iVBORw0KGgo=");
    const sharedPublicReply = await savedReplies.createShared(administrator, {
      name: "Integration shared update",
      body: "Hi {{requester_name}}, we are reviewing ticket {{ticket_number}}: {{ticket_title}}.",
      visibility: "public",
    });
    const sharedInternalReply = await savedReplies.createShared(administrator, {
      name: "Integration staff note",
      body: "Review request with {{team_name}}.",
      visibility: "internal",
    });
    const personalReply = await savedReplies.createPersonal(agent, {
      name: "Integration personal note",
      body: "Private draft for {{ticket_number}}.",
      visibility: "internal",
    });
    assert.equal(sharedPublicReply.reply.scope, "organization");
    assert.equal(personalReply.reply.scope, "personal");
    assert.equal(personalReply.reply.visibility, "internal");
    await assert.rejects(savedReplies.createShared(administrator, {
      name: "integration shared update",
      body: "Duplicate name, case-insensitive.",
      visibility: "public",
    }), ConflictException);

    const input = validationModule.parseCreateTicket({
      workspace: "requester",
      title: "Replacement laptop request",
      description: "The current laptop no longer supports required software.",
      categoryKey: "equipment_request",
      priorityKey: "normal",
      customFields: {
        itemName: "Laptop",
        quantity: 1,
        businessReason: "The current device is out of support.",
      },
    });
    const createdTicket = await tickets.create(requester, input);
    assert.equal(createdTicket.teamKey, "it-support");
    setEnvironment("INBOUND_EMAIL_SECRET", "integration-secret-" + "a".repeat(32));
    const { InboundMailController } = await import("../src/tickets/inbound-mail.controller.js");
    const inboundAttachments = new attachmentModule.AttachmentsService(ticketsRepository, database);
    const inbound = new InboundMailController(database, users, tickets, inboundAttachments);
    const mail = { from: requester.email, senderVerified: true, messageId: "integration-reply", ticketNumber: `HD-${createdTicket.ticketNumber}`, text: "Reply received through the gateway.", attachments: [{ name: "reply.txt", contentType: "text/plain", base64: Buffer.from("Email attachment").toString("base64") }] };
    const authorization = `Bearer ${process.env.INBOUND_EMAIL_SECRET}`;
    await inbound.receive(authorization, mail);
    assert.deepEqual(await inbound.receive(authorization, mail), { duplicate: true });
    const mailDetail = await tickets.get(requester, "requester", createdTicket.id);
    assert.equal(mailDetail.comments.filter((comment) => comment.body === mail.text).length, 1);
    assert.ok(mailDetail.attachments.some((attachment) => attachment.originalName === "reply.txt"));
    await assert.rejects(inbound.receive(authorization, { ...mail, from: unrelatedRequester.email, messageId: "unauthorized-reply" }), ForbiddenException);
    const failingInbound = new InboundMailController(database, users, tickets, { upload: async () => { throw new Error("storage failure"); } } as unknown as InstanceType<typeof attachmentModule.AttachmentsService>);
    await assert.rejects(failingInbound.receive(authorization, { ...mail, messageId: "retryable-reply", text: "This reply must roll back." }), /storage failure/);
    assert.equal((await tickets.get(requester, "requester", createdTicket.id)).comments.some((comment) => comment.body === "This reply must roll back."), false);
    await inbound.receive(authorization, { ...mail, messageId: "retryable-reply", text: "This reply must roll back." });
    const newMail = { from: requester.email, senderVerified: true, messageId: "new-mail-with-form", subject: "Equipment from email", text: "Requesting a laptop for work.", categoryKey: "equipment_request" };
    await assert.rejects(inbound.receive(authorization, newMail), /required/i);
    const createdFromMail = await inbound.receive(authorization, { ...newMail, customFields: { itemName: "Laptop", quantity: 1, businessReason: "Work" } });
    assert.ok('ticket' in createdFromMail && createdFromMail.ticket);
    const mailTicket = createdFromMail.ticket;
    const persistedFields = await database.query<{custom_fields:Record<string,unknown>}>("SELECT custom_fields FROM tickets WHERE id=$1",[mailTicket.id]);
    assert.equal(persistedFields.rows[0]?.custom_fields.itemName,"Laptop");
    assert.deepEqual(await inbound.receive(authorization, { ...newMail, customFields: { itemName: "Laptop", quantity: 1, businessReason: "Work" } }),{duplicate:true});
    await database.query("DELETE FROM tickets WHERE id=$1",[mailTicket.id]);
    const reportsModule = await import("../src/dashboard/dashboard.service.js");
    const reports = new reportsModule.DashboardService(database);
    const teamReport = await reports.getReports(agent, 'agent');
    assert.equal(teamReport.summary.total, 1);
    assert.equal(teamReport.summary.open, 1);
    assert.equal(teamReport.teams.find(team => team.name === 'IT Support')?.total, 1);
    assert.equal(teamReport.volume.reduce((total, day) => total + day.created, 0), 1);
    await assert.rejects(reports.getReports(requester, 'requester'), ForbiddenException);
    const page=await tickets.page(agent,"agent",25,0,{priorities:["normal"],statuses:[],teams:[],assignee:"any",scope:"all",overdue:false});
    assert.ok(page.tickets.some(ticket=>ticket.id===createdTicket.id));
    assert.equal(page.total,page.tickets.length);
    const prior=await tickets.create(requester,input);
    await database.query("UPDATE tickets SET created_at=now()-interval '10 days',resolved_at=now() WHERE id=$1",[prior.id]);
    const day=new Date().toISOString().slice(0,10);
    const filters={from:day,to:day,timeZone:"UTC",teamId:null,priority:null,statusKey:null};
    const daily=await reports.getReports(agent,"agent",filters);
    assert.equal(daily.summary.resolved,1);
    assert.equal(daily.volume.reduce((sum,row)=>sum+row.resolved,0),1);
    assert.equal(daily.summary.total,1);
    const stream=await reports.exportReport(agent,"agent",filters);
    let csv="";
    for await(const chunk of stream)csv+=chunk;
    assert.match(csv,/Tickets resolved in period/);
    assert.match(csv,/Team workload/);
    assert.match(csv,/Replacement laptop request/);
    await database.query("DELETE FROM tickets WHERE id=$1",[prior.id]);
    const {UpdatesService}=await import("../src/updates/updates.service.js");
    const updates=new UpdatesService(database);
    assert.equal((await updates.status()).channel,"stable");
    await updates.configure({automatic:false,channel:"beta",emailEnabled:false});
    assert.equal((await updates.status()).channel,"beta");
    const {TutorialsController}=await import("../src/tutorials/tutorials.controller.js");
    const tutorials=new TutorialsController(database);
    await tutorials.save(requester,{guide:"requester",outcome:"completed"});
    assert.equal((await tutorials.list(requester)).guides.find(g=>g.guide==="requester")?.outcome,"completed");
    await assert.rejects(()=>tutorials.save(requester,{guide:"admin",outcome:"completed"}),ForbiddenException);


    // Exercise the actual reminder delivery query against PostgreSQL, including
    // users whose current permissions or email preferences no longer allow mail.
    const automationModule = await import("../src/tickets/automation.service.js");
    const delivered: string[] = [];
    const automation = new automationModule.AutomationService(database, {
      isConfigured: true,
      send: async (message: { to: string }) => { delivered.push(message.to); },
    } as never);
    await database.query(`INSERT INTO automation_mail_outbox(recipient,subject,body,ticket_id) VALUES
      ($1,'Reminder','Test', $3), ($2,'Reminder','Test', $3)`, [agent.email, unrelatedRequester.email, createdTicket.id]);
    await automation.deliverMail();
    assert.deepEqual(delivered, [agent.email]);
    await database.query("UPDATE users SET email_notifications=false WHERE id=$1", [agent.id]);
    await database.query("INSERT INTO automation_mail_outbox(recipient,subject,body,ticket_id) VALUES ($1,'Reminder','Test',$2)", [agent.email, createdTicket.id]);
    await automation.deliverMail();
    assert.deepEqual(delivered, [agent.email]);
    await database.query("UPDATE users SET email_notifications=true WHERE id=$1", [agent.id]);
    await database.query("DELETE FROM team_memberships WHERE user_id=$1", [agent.id]);
    await database.query("INSERT INTO automation_mail_outbox(recipient,subject,body,ticket_id) VALUES ($1,'Reminder','Test',$2)", [agent.email, createdTicket.id]);
    await automation.deliverMail();
    assert.deepEqual(delivered, [agent.email]);
    await database.query("INSERT INTO team_memberships(user_id,team_id) SELECT $1,id FROM teams WHERE is_default=true", [agent.id]);
    const timedRule = await database.query<{id:string}>("INSERT INTO automation_rules(name,trigger_key,after_hours) VALUES ('Integration reminder','reminder',1) RETURNING id");
    await database.query("UPDATE tickets SET created_at=now()-interval '2 hours' WHERE id=$1",[createdTicket.id]);
    await automation.scheduled();
    assert.equal((await database.query("SELECT 1 FROM automation_runs WHERE rule_id=$1 AND ticket_id=$2",[timedRule.rows[0]!.id,createdTicket.id])).rowCount,1);
    await database.query("DELETE FROM automation_rules WHERE id=$1",[timedRule.rows[0]!.id]);
    await database.query("UPDATE tickets SET created_at=now() WHERE id=$1",[createdTicket.id]);

    const secondaryTeam = await database.query<{ id: string }>(
      "INSERT INTO teams (key, name, description) VALUES ($1, $2, $3) RETURNING id",
      ["desktop-support", "Desktop Support", "Second integration team"],
    );
    const secondaryTeamId = secondaryTeam.rows[0]?.id;
    assert.ok(secondaryTeamId);

    const otherTeamAgent = await createAccount(database, users, "other-agent@example.test", "Other Team Agent", "agent", false);
    assert.equal((await savedViews.list(otherTeamAgent)).customSavedViews.some((view) => view.id === personalView.id), false);
    const teamObserver = await createAccount(database, users, "observer@example.test", "Team Observer", "agent", false);
    const multiTeamAgent = await createAccount(database, users, "multi-team@example.test", "Multi Team Agent", "agent", true);
    const mixedRoleFollowerAccount = await createAccount(database, users, "mixed-follower@example.test", "Mixed Role Follower", "requester", false);
    await database.query(`
      INSERT INTO user_roles (user_id, role_id)
      SELECT $1, id FROM roles WHERE key = 'agent'
    `, [mixedRoleFollowerAccount.id]);
    await database.query(`
      INSERT INTO team_memberships (user_id, team_id)
      SELECT $1, id FROM teams WHERE is_default = true
    `, [mixedRoleFollowerAccount.id]);
    const mixedRoleFollower = await users.findActiveById(mixedRoleFollowerAccount.id);
    assert.ok(mixedRoleFollower);
    assert.deepEqual(new Set(mixedRoleFollower.roles), new Set(["requester", "agent"]));
    await database.query("INSERT INTO team_memberships (user_id, team_id) VALUES ($1, $2), ($3, $2), ($4, $2)", [
      otherTeamAgent.id,
      secondaryTeamId,
      teamObserver.id,
      multiTeamAgent.id,
    ]);
    const refreshedOtherTeamAgent = await users.findActiveById(otherTeamAgent.id);
    const refreshedTeamObserver = await users.findActiveById(teamObserver.id);
    const refreshedMultiTeamAgent = await users.findActiveById(multiTeamAgent.id);
    assert.ok(refreshedOtherTeamAgent);
    assert.ok(refreshedTeamObserver);
    assert.ok(refreshedMultiTeamAgent);
    assert.equal(refreshedMultiTeamAgent.teamIds.length, 2);
    const { EquipmentController } = await import("../src/tickets/equipment.controller.js");
    const equipment = new EquipmentController(database, tickets, {send:async()=>{}} as never);
    const equipmentItem = await database.query<{id:string}>("INSERT INTO equipment_catalog(name) VALUES ('Integration laptop') RETURNING id");
    const equipmentRequest = await database.query<{id:string}>("INSERT INTO equipment_requests(requester_id,item_id,item_name,justification,status,ticket_id) VALUES ($1,$2,'Integration laptop','Work','approved',$3) RETURNING id", [requester.id,equipmentItem.rows[0]!.id,createdTicket.id]);
    const equipmentId = equipmentRequest.rows[0]!.id;
    await equipment.rules(administrator,equipmentItem.rows[0]!.id,{approvalRequired:true,approvalMinimum:0,approverIds:[],approvalRequesterIds:[requester.id]});
    assert.deepEqual((await equipment.list(administrator)).catalog.find((item)=>item.id===equipmentItem.rows[0]!.id)?.approval_requester_ids,[requester.id]);
    assert.deepEqual((await equipment.list(requester)).catalog.find((item)=>item.id===equipmentItem.rows[0]!.id)?.approval_requester_ids,[]);
    const scopedApproval=await equipment.request(requester,{itemId:equipmentItem.rows[0]!.id,justification:'Work',customFields:{itemName:'Integration laptop',quantity:1,businessReason:'Work'}});
    assert.equal(scopedApproval.status,'pending');
    const noApproval=await equipment.request(unrelatedRequester,{itemId:equipmentItem.rows[0]!.id,justification:'Work',customFields:{itemName:'Integration laptop',quantity:1,businessReason:'Work'}});
    assert.equal(noApproval.status,'approved');
    await database.query('DELETE FROM tickets WHERE id=ANY($1::uuid[])',[[scopedApproval.ticket_id,noApproval.ticket_id]]);
    await database.query("UPDATE equipment_catalog SET options='[\"Small\",\"Large\"]'::jsonb, approval_required=false WHERE id=$1",[equipmentItem.rows[0]!.id]);
    const optionRequest = await equipment.request(requester,{itemId:equipmentItem.rows[0]!.id,justification:'Work',option:'Large',customFields:{itemName:'Integration laptop',quantity:1,businessReason:'Work'}});
    await database.query("UPDATE equipment_catalog SET options='[\"Small\"]'::jsonb WHERE id=$1",[equipmentItem.rows[0]!.id]);
    assert.equal((await database.query<{selected_option:string}>("SELECT selected_option FROM equipment_requests WHERE id=$1",[optionRequest.id])).rows[0]?.selected_option,'Large');
    await database.query("DELETE FROM tickets WHERE id=$1",[optionRequest.ticket_id]);
    await database.query("UPDATE equipment_requests SET status='pending',approver_ids=ARRAY[$2::uuid] WHERE id=$1",[equipmentId,unrelatedRequester.id]);
    await database.query("INSERT INTO ticket_activity(ticket_id,actor_id,event_key,details,visible_to_requester) VALUES ($1,$2,'equipment_approval_requested',$3::jsonb,false)",[createdTicket.id,requester.id,JSON.stringify({requestId:equipmentId})]);
    const { UserNotificationsController } = await import("../src/tickets/user-notifications.controller.js");
    const notifications = new UserNotificationsController(database);
    assert.equal((await notifications.list(unrelatedRequester,'requester')).notifications.some((row) => row.eventKey === 'equipment_approval_requested' && row.ticketId === createdTicket.id),true);
    assert.equal((await notifications.list(requester,'requester')).notifications.some((row) => row.eventKey === 'equipment_approval_requested' && row.ticketId === createdTicket.id),false);
    await database.query("UPDATE equipment_requests SET status='approved' WHERE id=$1",[equipmentId]);
    assert.equal((await notifications.list(unrelatedRequester,'requester')).notifications.some((row) => row.eventKey === 'equipment_approval_requested' && row.ticketId === createdTicket.id),false);
    assert.equal((await equipment.list(refreshedOtherTeamAgent)).requests.some((row) => row.id === equipmentId), false);
    await database.query("INSERT INTO ticket_co_assignees(ticket_id,user_id) VALUES ($1,$2)",[createdTicket.id,refreshedOtherTeamAgent.id]);
    assert.equal((await equipment.list(refreshedOtherTeamAgent)).requests.find((row) => row.id === equipmentId)?.can_fulfill, true);
    assert.equal((await equipment.list(refreshedTeamObserver)).requests.some((row) => row.id === equipmentId), false);
    assert.equal((await equipment.list(requester)).requests.find((row) => row.id === equipmentId)?.can_fulfill, false);
    await database.query("DELETE FROM ticket_co_assignees WHERE ticket_id=$1 AND user_id=$2",[createdTicket.id,refreshedOtherTeamAgent.id]);

    const otherAgentSavedReplies = await savedReplies.list(otherTeamAgent);
    assert.ok(otherAgentSavedReplies.replies.some((reply) => reply.id === sharedPublicReply.reply.id));
    assert.ok(otherAgentSavedReplies.replies.some((reply) => reply.id === sharedInternalReply.reply.id));
    assert.equal(otherAgentSavedReplies.replies.some((reply) => reply.id === personalReply.reply.id), false);
    const publicOnlyAgent = { ...agent, permissions: agent.permissions?.filter((permission) => permission !== "tickets.internal_note") };
    const publicOnlyReplies = await savedReplies.list(publicOnlyAgent);
    assert.equal(publicOnlyReplies.replies.some((reply) => reply.visibility === "internal"), false);

    assert.equal((await tickets.list(requester, "requester")).some((ticket) => ticket.id === createdTicket.id), true);
    assert.equal((await tickets.list(unrelatedRequester, "requester")).some((ticket) => ticket.id === createdTicket.id), false);
    assert.equal((await tickets.list(agent, "agent")).some((ticket) => ticket.id === createdTicket.id), true);
    assert.equal((await tickets.list(refreshedOtherTeamAgent, "agent")).some((ticket) => ticket.id === createdTicket.id), false);
    assert.equal((await tickets.list(refreshedTeamObserver, "agent")).some((ticket) => ticket.id === createdTicket.id), false);
    assert.equal((await tickets.list(refreshedMultiTeamAgent, "agent")).some((ticket) => ticket.id === createdTicket.id), true);
    assert.equal((await tickets.search(requester, "requester", "laptop")).some((ticket) => ticket.id === createdTicket.id), true);
    assert.equal((await tickets.search(unrelatedRequester, "requester", "laptop")).some((ticket) => ticket.id === createdTicket.id), false);
    assert.equal((await tickets.search(agent, "agent", "replacement laptop")).some((ticket) => ticket.id === createdTicket.id), true);
    assert.equal((await tickets.search(administrator, "admin", `HD-${createdTicket.ticketNumber}`)).some((ticket) => ticket.id === createdTicket.id), true);
    const bulkStatus = await tickets.updateBulkStatus(agent, validationModule.parseBulkUpdateTicketStatus({
      workspace: "agent",
      ticketIds: [createdTicket.id, "33333333-3333-4333-8333-333333333333"],
      statusKey: "in_progress",
    }));
    assert.deepEqual(bulkStatus, { updatedIds: [createdTicket.id], failedIds: ["33333333-3333-4333-8333-333333333333"] });
    assert.equal((await tickets.get(agent, "agent", createdTicket.id)).statusKey, "in_progress");

    const viewOnlyInput = validationModule.parseUpdateTicketFollowers({
      workspace: "agent",
      followers: [{ userId: mixedRoleFollower.id, accessLevel: "view_only" }],
    });
    await tickets.updateFollowers(agent, viewOnlyInput, createdTicket.id);
    const viewOnlyDetail = await tickets.get(mixedRoleFollower, "requester", createdTicket.id);
    assert.equal(viewOnlyDetail.viewerFollowerAccessLevel, "view_only");
    await assert.rejects(tickets.addComment(mixedRoleFollower, {
      workspace: "requester",
      body: "This View-Only reply must be denied.",
      isInternal: false,
    }, createdTicket.id), ForbiddenException);
    const viewOnlyUploadPath = join(attachmentRoot, "view-only-follower-upload.txt");
    const viewOnlyBytes = Buffer.from("This View-Only upload must be denied.");
    await writeFile(viewOnlyUploadPath, viewOnlyBytes);
    await assert.rejects(attachments.upload(mixedRoleFollower, "requester", createdTicket.id, null, [{
      path: viewOnlyUploadPath,
      originalname: "view-only.txt",
      mimetype: "text/plain",
      size: viewOnlyBytes.byteLength,
    }]), ForbiddenException);

    const agentWorkspaceReply = await tickets.addComment(mixedRoleFollower, {
      workspace: "agent",
      body: "This reply is allowed from the Agent workspace.",
      isInternal: false,
    }, createdTicket.id);
    assert.equal(agentWorkspaceReply.body, "This reply is allowed from the Agent workspace.");

    await tickets.updateFollowers(agent, validationModule.parseUpdateTicketFollowers({
      workspace: "agent",
      followers: [{ userId: mixedRoleFollower.id, accessLevel: "contributor" }],
    }), createdTicket.id);
    const contributorReply = await tickets.addComment(mixedRoleFollower, {
      workspace: "requester",
      body: "This reply is allowed from Contributor access.",
      isInternal: false,
    }, createdTicket.id);
    assert.equal(contributorReply.body, "This reply is allowed from Contributor access.");
    const contributorUploadPath = join(attachmentRoot, "contributor-follower-upload.txt");
    const contributorBytes = Buffer.from("Contributor attachment.");
    await writeFile(contributorUploadPath, contributorBytes);
    const [contributorAttachment] = await attachments.upload(mixedRoleFollower, "requester", createdTicket.id, null, [{
      path: contributorUploadPath,
      originalname: "contributor.txt",
      mimetype: "text/plain",
      size: contributorBytes.byteLength,
    }]);
    assert.ok(contributorAttachment);
    await assert.rejects(tickets.get(refreshedOtherTeamAgent, "agent", createdTicket.id), NotFoundException);
    assert.equal((await tickets.list(administrator, "admin")).some((ticket) => ticket.id === createdTicket.id), true);

    await tickets.claim(agent, "agent", createdTicket.id);
    await tickets.updateAssignment(agent, validationModule.parseUpdateTicketAssignment({
      workspace: "agent",
      teamId: secondaryTeamId,
      primaryAssigneeId: refreshedOtherTeamAgent.id,
      coAssigneeIds: [],
      keepPreviousPrimaryAsCoAssignee: false,
    }), createdTicket.id);
    assert.equal((await tickets.list(agent, "agent")).some((ticket) => ticket.id === createdTicket.id), false);
    assert.equal((await tickets.list(refreshedOtherTeamAgent, "agent")).some((ticket) => ticket.id === createdTicket.id), true);
    assert.equal((await tickets.list(refreshedTeamObserver, "agent")).some((ticket) => ticket.id === createdTicket.id), true);
    assert.equal((await tickets.list(refreshedMultiTeamAgent, "agent")).some((ticket) => ticket.id === createdTicket.id), true);

    const defaultTeamId = agent.teamIds[0];
    assert.ok(defaultTeamId);
    const returnedAssignment = await tickets.updateAssignment(refreshedOtherTeamAgent, validationModule.parseUpdateTicketAssignment({
      workspace: "agent",
      teamId: defaultTeamId,
      primaryAssigneeId: agent.id,
      coAssigneeIds: [],
      keepPreviousPrimaryAsCoAssignee: true,
    }), createdTicket.id);
    assert.ok(returnedAssignment.coAssignees.some((coAssignee) => coAssignee.id === refreshedOtherTeamAgent.id));
    assert.equal((await tickets.list(agent, "agent")).some((ticket) => ticket.id === createdTicket.id), true);
    assert.equal((await tickets.list(refreshedOtherTeamAgent, "agent")).some((ticket) => ticket.id === createdTicket.id), true);
    assert.equal((await tickets.list(refreshedTeamObserver, "agent")).some((ticket) => ticket.id === createdTicket.id), false);
    assert.equal((await tickets.list(refreshedMultiTeamAgent, "agent")).some((ticket) => ticket.id === createdTicket.id), true);

    await tickets.addComment(agent, {
      workspace: "agent",
      body: "We are preparing a replacement device.",
      isInternal: false,
    }, createdTicket.id);
    const privateNote = await tickets.addComment(agent, {
      workspace: "agent",
      body: "Internal procurement note for integration test.",
      isInternal: true,
    }, createdTicket.id);
    const { DashboardService } = await import("../src/dashboard/dashboard.service.js");
    const dashboard = new DashboardService(database);
    const limitedAgent = {...agent, permissions:['tickets.view_team']};
    assert.equal((await dashboard.getOverview(limitedAgent,'agent')).activity.some((event) => event.eventKey === 'internal_note_added'),false);
    assert.equal((await dashboard.getOverview(agent,'agent')).activity.some((event) => event.eventKey === 'internal_note_added'),true);

    const publicPath = join(attachmentRoot, "requester-upload.txt");
    const internalPath = join(attachmentRoot, "agent-private-upload.txt");
    const publicBytes = Buffer.from("Requester-visible attachment.");
    const internalBytes = Buffer.from("Staff-only attachment.");
    await writeFile(publicPath, publicBytes);
    await writeFile(internalPath, internalBytes);

    const [publicAttachment] = await attachments.upload(requester, "requester", createdTicket.id, null, [{
      path: publicPath,
      originalname: "request.txt",
      mimetype: "text/plain",
      size: publicBytes.byteLength,
    }]);
    const [internalAttachment] = await attachments.upload(agent, "agent", createdTicket.id, privateNote.id, [{
      path: internalPath,
      originalname: "internal.txt",
      mimetype: "text/plain",
      size: internalBytes.byteLength,
    }]);
    assert.ok(publicAttachment);
    assert.ok(internalAttachment);

    const requesterDownload = await attachments.download(requester, "requester", createdTicket.id, publicAttachment.id);
    assert.deepEqual(await readFile(requesterDownload.path), publicBytes);
    await assert.rejects(
      attachments.download(requester, "requester", createdTicket.id, internalAttachment.id),
      NotFoundException,
    );
    const agentDownload = await attachments.download(agent, "agent", createdTicket.id, internalAttachment.id);
    assert.deepEqual(await readFile(agentDownload.path), internalBytes);

    const requesterDetail = await tickets.get(requester, "requester", createdTicket.id);
    assert.ok(requesterDetail.comments.some((comment) => comment.body === "We are preparing a replacement device."));
    assert.ok(requesterDetail.comments.some((comment) => comment.body === "This reply is allowed from the Agent workspace."));
    assert.ok(requesterDetail.comments.some((comment) => comment.body === "This reply is allowed from Contributor access."));
    assert.equal(requesterDetail.comments.some((comment) => comment.body === "Internal procurement note for integration test."), false);
    await assert.rejects(tickets.get(unrelatedRequester, "requester", createdTicket.id), NotFoundException);
    await assert.rejects(tickets.updateStatus(agent, { workspace: "agent", statusKey: "resolved" }, createdTicket.id), /Complete the linked equipment request/);
    await database.query("UPDATE equipment_requests SET status='delivered' WHERE id=$1",[equipmentId]);
    await equipment.update(requester,equipmentId,{status:'confirmed'});
    const resolvedTicket = await tickets.get(agent,"agent",createdTicket.id);
    assert.equal(resolvedTicket.statusGroup, "resolved");
    assert.equal((await database.query<{status:string}>("SELECT status FROM equipment_requests WHERE id=$1",[equipmentId])).rows[0]?.status,"confirmed");
    await assert.rejects(tickets.reopen(requester,"requester",createdTicket.id), /new equipment request/i);
    const reportToday=new Date().toISOString().slice(0,10);
    await database.query("UPDATE tickets SET created_at=now()-interval '2 days' WHERE id=$1",[createdTicket.id]);
    const resolvedReport=await reports.getReports(agent,"agent",{from:reportToday,to:reportToday,teamId:null,priority:null,statusKey:null,timeZone:"UTC"});
    assert.equal(resolvedReport.summary.resolved,resolvedReport.volume.reduce((sum,day)=>sum+day.resolved,0));
    assert.ok(resolvedReport.summary.resolved>=1);
    const declined=await equipment.otherRequest(requester,{justification:'Need an adapter',customFields:{itemName:'Other equipment',quantity:1,businessReason:'Need an adapter'}});
    await equipment.update(administrator,declined.id,{status:'declined'});
    assert.equal((await tickets.get(requester,"requester",declined.ticket_id)).statusGroup,"cancelled");

    await database.onModuleDestroy();
    database = new databaseModule.DatabaseService();
    await database.onModuleInit();

    const restartedRepository = new ticketRepositoryModule.TicketsRepository(database);
    const restartedTickets = new ticketServiceModule.TicketsService(
      restartedRepository,
      new formsModule.OrganizationFormsService(database),
    );
    const restartedAttachments = new attachmentModule.AttachmentsService(restartedRepository);
    await restartedAttachments.onModuleInit();
    const restartedSavedReplies = new savedReplyModule.SavedRepliesService(database);
    const restartedSavedViews = new savedViewsModule.SavedViewsService(database);
    const restartedOwnerReplies = await restartedSavedReplies.list(agent);
    const restartedOtherReplies = await restartedSavedReplies.list(otherTeamAgent);
    assert.ok(restartedOwnerReplies.replies.some((reply) => reply.id === personalReply.reply.id && reply.scope === "personal"));
    assert.equal(restartedOtherReplies.replies.some((reply) => reply.id === personalReply.reply.id), false);
    const restartedOwnerViews = await restartedSavedViews.list(agent);
    const restartedOtherViews = await restartedSavedViews.list(otherTeamAgent);
    assert.deepEqual(restartedOwnerViews.organizationSavedViews, [organizationView]);
    assert.deepEqual(restartedOwnerViews.savedViews, [personalView]);
    assert.equal(restartedOwnerViews.isPersonalized, true);
    assert.equal(restartedOtherViews.customSavedViews.some((view) => view.id === personalView.id), false);
    const restartedAgentProfile = await new userModule.UserRepository(database).findActiveById(agent.id);
    assert.equal(restartedAgentProfile?.themePreference, "device");
    assert.equal(restartedAgentProfile?.avatarDataUrl, "data:image/png;base64,iVBORw0KGgo=");

    assert.equal((await restartedTickets.list(requester, "requester")).some((ticket) => ticket.id === createdTicket.id), true);
    assert.equal((await restartedTickets.list(unrelatedRequester, "requester")).some((ticket) => ticket.id === createdTicket.id), false);
    assert.equal((await restartedTickets.list(refreshedOtherTeamAgent, "agent")).some((ticket) => ticket.id === createdTicket.id), true);
    assert.equal((await restartedTickets.list(refreshedTeamObserver, "agent")).some((ticket) => ticket.id === createdTicket.id), false);
    const persistedPublicDownload = await restartedAttachments.download(requester, "requester", createdTicket.id, publicAttachment.id);
    assert.deepEqual(await readFile(persistedPublicDownload.path), publicBytes);
    const persistedContributorDownload = await restartedAttachments.download(mixedRoleFollower, "requester", createdTicket.id, contributorAttachment.id);
    assert.deepEqual(await readFile(persistedContributorDownload.path), contributorBytes);
    await assert.rejects(
      restartedAttachments.download(requester, "requester", createdTicket.id, internalAttachment.id),
      NotFoundException,
    );
    const persistedInternalDownload = await restartedAttachments.download(agent, "agent", createdTicket.id, internalAttachment.id);
    assert.deepEqual(await readFile(persistedInternalDownload.path), internalBytes);
    const persistedAgentDetail = await restartedTickets.get(agent, "agent", createdTicket.id);
    assert.equal(persistedAgentDetail.statusGroup, "resolved");
    assert.ok(persistedAgentDetail.comments.some((comment) => comment.body === "Internal procurement note for integration test."));
    const sourceTicket = await restartedTickets.create(requester, validationModule.parseCreateTicket({
      workspace: "requester", title: "Duplicate monitor issue", description: "Monitor flickers", categoryKey: "report_issue", priorityKey: "normal", customFields: {},
    }));
    const targetTicket = await restartedTickets.create(requester, validationModule.parseCreateTicket({
      workspace: "requester", title: "Monitor issue", description: "Same display", categoryKey: "report_issue", priorityKey: "normal", customFields: {},
    }));
    await restartedTickets.addComment(requester, validationModule.parseAddComment({ workspace: "requester", body: "Additional detail", isInternal: false }), sourceTicket.id);
    const { TicketRelationsController } = await import("../src/tickets/ticket-relations.controller.js");
    const relations = new TicketRelationsController(database, restartedTickets);
    const merged = await relations.merge(administrator, sourceTicket.id, { workspace: "admin", targetTicketNumber: `HD-${targetTicket.ticketNumber}` });
    assert.equal(merged.targetTicketId, targetTicket.id);
    assert.equal((await restartedTickets.get(requester, "requester", sourceTicket.id)).id, targetTicket.id);
    assert.equal((await restartedTickets.list(requester, "requester")).some((ticket) => ticket.id === sourceTicket.id), false);
    assert.ok((await restartedTickets.get(requester, "requester", targetTicket.id)).comments.some((comment) => comment.body === "Additional detail" && comment.originTicketNumber === sourceTicket.ticketNumber));
    await assert.rejects(database.query("UPDATE tickets SET title='should fail' WHERE id=$1", [sourceTicket.id]), /read-only/);
    const options = await restartedTickets.assignmentOptions(administrator, "admin", targetTicket.id);
    assert.ok(options.agents.every((candidate) => Number.isFinite(candidate.openTicketCount)));
    const { DirectoryController } = await import("../src/auth/directory.controller.js");
    const directory = new DirectoryController(database);
    await database.query("INSERT INTO directory_accounts(directory_id,user_id,pending_email,pending_current_email,pending_observed_at) VALUES('cn=integration',$1,'new-requester@example.test',$2,now())",[requester.id,requester.email]);
    await database.query("INSERT INTO user_sessions(id,user_id,created_at,expires_at,last_active_at) VALUES($1,$2,now(),now()+interval '1 day',now())",['a'.repeat(43),requester.id]);
    await database.query("INSERT INTO password_reset_tokens(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",[requester.id,'b'.repeat(64)]);
    await assert.rejects(directory.approveEmail(administrator,{userId:requester.id,currentEmail:requester.email,directoryEmail:'stale@example.test',confirm:true}),ConflictException);
    await assert.rejects(directory.approveEmail(requester,{userId:requester.id,currentEmail:requester.email,directoryEmail:'new-requester@example.test',confirm:true}),ForbiddenException);
    await database.query("UPDATE directory_accounts SET pending_observed_at=now()-interval '16 minutes' WHERE user_id=$1",[requester.id]);
    await assert.rejects(directory.approveEmail(administrator,{userId:requester.id,currentEmail:requester.email,directoryEmail:'new-requester@example.test',confirm:true}),ConflictException);
    await database.query('UPDATE directory_accounts SET pending_email=$2,pending_observed_at=now() WHERE user_id=$1',[requester.id,unrelatedRequester.email]);
    await assert.rejects(directory.approveEmail(administrator,{userId:requester.id,currentEmail:requester.email,directoryEmail:unrelatedRequester.email,confirm:true}),ConflictException);
    await database.query("UPDATE directory_accounts SET pending_email='new-requester@example.test' WHERE user_id=$1",[requester.id]);
    await directory.approveEmail(administrator,{userId:requester.id,currentEmail:requester.email,directoryEmail:'new-requester@example.test',confirm:true});
    assert.equal((await database.query('SELECT 1 FROM user_sessions WHERE user_id=$1',[requester.id])).rowCount,0);
    assert.equal((await database.query('SELECT 1 FROM password_reset_tokens WHERE user_id=$1 AND invalidated_at IS NOT NULL',[requester.id])).rowCount,1);
    assert.equal((await database.query('SELECT 1 FROM admin_audit_log WHERE event_key=\'directory_email_approved\' AND entity_id=$1',[requester.id])).rowCount,1);
    assert.equal((await new userModule.UserRepository(database).findActiveById(requester.id))?.email,'new-requester@example.test');
  } finally {
    await database?.onModuleDestroy();
    restoreEnvironment();
    await schemaPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await schemaPool.end();
    await rm(attachmentRoot, { recursive: true, force: true });
  }
});

async function createAccount(
  database: import("../src/database/database.service.js").DatabaseService,
  users: import("../src/auth/user.repository.js").UserRepository,
  email: string,
  displayName: string,
  roleKey: "requester" | "agent",
  joinDefaultTeam: boolean,
) {
  const created = await database.query<{ id: string }>(`
    INSERT INTO users (email, display_name, password_hash, email_verified)
    VALUES ($1, $2, 'integration-account', true)
    RETURNING id
  `, [email, displayName]);
  const userId = created.rows[0]?.id;
  assert.ok(userId);

  const role = await database.query(
    "INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = $2",
    [userId, roleKey],
  );
  assert.equal(role.rowCount, 1);

  if (joinDefaultTeam) {
    const membership = await database.query(`
      INSERT INTO team_memberships (user_id, team_id)
      SELECT $1, id FROM teams WHERE is_default = true
    `, [userId]);
    assert.equal(membership.rowCount, 1);
  }

  const user = await users.findActiveById(userId);
  assert.ok(user);
  return user;
}
