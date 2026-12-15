import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Optional, Param, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { CurrentUser } from '@nestjs/authentication';
import { MailerService } from './mailer.service.js';
import { TicketsService } from './tickets.service.js';
import { hasPermission } from '../auth/permissions.js';
import type { AuthUser } from '../auth/auth.types.js';
import { DatabaseService } from '../database/database.service.js';
import { TicketNotificationsService } from './ticket-notifications.service.js';
import { attachmentStorageDirectory, safeContentType } from './attachment.config.js';
import { NotificationOutboxService } from './notification-outbox.service.js';
function text(value: unknown, max: number): string { if(typeof value !== 'string' || !value.trim() || value.length > max) throw new BadRequestException('Enter a valid value.'); return value.trim(); }
function id(value: unknown): string { const result = text(value,36); if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result)) throw new BadRequestException('Invalid identifier.'); return result; }
function admin(user:AuthUser) { if(!hasPermission(user,'admin.settings')) throw new ForbiddenException(); }
function options(value:unknown):string[] {
 if(value===undefined)return [];
 if(!Array.isArray(value)||value.length>30)throw new BadRequestException('Choose no more than 30 equipment options.');
 const parsed=value.map(option=>text(option,100));
 if(new Set(parsed.map(option=>option.toLowerCase())).size!==parsed.length)throw new BadRequestException('Equipment options must be unique.');
 return parsed;
}
function optionalText(value:unknown, maximum:number):string|null { if(value===undefined||value===null||value==='')return null;if(typeof value!=='string'||value.trim().length>maximum)throw new BadRequestException('Enter a valid equipment identifier.');return value.trim()||null; }
function optionalDate(value:unknown):string|null { if(value===undefined||value===null||value==='')return null;if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw new BadRequestException('Enter a valid calendar date.');const parsed=new Date(`${value}T00:00:00Z`);if(Number.isNaN(parsed.getTime())||parsed.toISOString().slice(0,10)!==value)throw new BadRequestException('Enter a valid calendar date.');return value; }
@Controller('equipment')
export class EquipmentController {
 constructor(private readonly database:DatabaseService, private readonly tickets:TicketsService, private readonly mailer:MailerService, @Optional() private readonly ticketNotifications?:TicketNotificationsService, @Optional() private readonly outbox?:NotificationOutboxService) {}
 private async sendEmail(message:{to:string;subject:string;text:string}) { if(this.outbox)await this.outbox.email(message,'equipment_request');else await this.mailer.send(message); }
 @Get() async list(@CurrentUser() user:AuthUser) {
  const isManager=hasPermission(user,'admin.settings');
  const catalog = await this.database.query(`SELECT item.id,item.name,item.description,item.price,item.available,item.approval_required,item.approval_minimum,item.approver_ids,item.options,item.request_category_key,category.name AS request_category_name,CASE WHEN $1::boolean THEN item.approval_requester_ids ELSE '{}'::uuid[] END AS approval_requester_ids,(SELECT count(*)::int FROM equipment_assets asset WHERE asset.catalog_item_id=item.id AND asset.status='available') AS available_assets FROM equipment_catalog item JOIN ticket_categories category ON category.key=item.request_category_key ORDER BY item.name`,[isManager]);
  const requests = await this.database.query(`SELECT r.*, r.item_name AS name, u.display_name AS requester_name, linked.ticket_number::text AS ticket_number, linked.custom_fields AS ticket_custom_fields, (SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.original_name,'contentType',a.content_type,'sizeBytes',a.size_bytes) ORDER BY a.created_at),'[]'::jsonb) FROM ticket_attachments a LEFT JOIN ticket_comments c ON c.id=a.comment_id WHERE a.ticket_id=r.ticket_id AND (a.comment_id IS NULL OR c.is_internal=false)) AS ticket_attachments, ($5::boolean AND linked.id IS NOT NULL AND ($6::boolean OR ($4::boolean AND (linked.routed_team_id=ANY($3::uuid[]) OR linked.primary_assignee_id=$2 OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id=linked.id AND ca.user_id=$2))))) AS can_fulfill FROM equipment_requests r JOIN users u ON u.id=r.requester_id LEFT JOIN tickets linked ON linked.id=r.ticket_id WHERE ($1::boolean OR r.requester_id=$2 OR (r.status='pending' AND $2::uuid=ANY(r.approver_ids)) OR ($4::boolean AND r.ticket_id IS NOT NULL AND EXISTS (SELECT 1 FROM tickets t WHERE t.id=r.ticket_id AND (t.routed_team_id=ANY($3::uuid[]) OR t.primary_assignee_id=$2 OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id=t.id AND ca.user_id=$2))))) ORDER BY r.created_at DESC`,[hasPermission(user,'tickets.view_all') || hasPermission(user,'admin.settings'),user.id,user.teamIds,hasPermission(user,'tickets.view_team'),hasPermission(user,'tickets.edit'),hasPermission(user,'tickets.view_all')]);
  const approvers=isManager ? (await this.database.query('SELECT id,display_name FROM users WHERE is_active=true ORDER BY display_name')).rows : [];
  const assets=isManager ? (await this.database.query(`SELECT asset.id,asset.catalog_item_id,asset.asset_tag,asset.serial_number,asset.purchase_date,asset.warranty_expires,asset.status,asset.assigned_user_id,asset.assigned_at,asset.notes,asset.created_at,item.name AS item_name,assigned.display_name AS assigned_name FROM equipment_assets asset JOIN equipment_catalog item ON item.id=asset.catalog_item_id LEFT JOIN users assigned ON assigned.id=asset.assigned_user_id ORDER BY item.name,asset.asset_tag NULLS LAST,asset.serial_number NULLS LAST,asset.created_at`)).rows : [];
  return {catalog:catalog.rows,requests:requests.rows,approvers,assets};
 }

 @Get('requests/:id/review') async review(@CurrentUser() user:AuthUser,@Param('id') requestId:string) {
  const request=(await this.database.query<{id:string;ticket_id:string|null;status:string;requester_id:string;approver_ids:string[]}>(`SELECT id,ticket_id,status,requester_id,approver_ids FROM equipment_requests WHERE id=$1`,[id(requestId)])).rows[0];
  const namedApprover=request?.status==='pending' && request.approver_ids.includes(user.id);
  if(!request?.ticket_id || !(request.requester_id===user.id || hasPermission(user,'tickets.view_all') || hasPermission(user,'admin.settings') || namedApprover || (hasPermission(user,'tickets.view_team') && (await this.database.query(`SELECT 1 FROM tickets WHERE id=$1 AND (routed_team_id=ANY($2::uuid[]) OR primary_assignee_id=$3 OR EXISTS(SELECT 1 FROM ticket_co_assignees WHERE ticket_id=$1 AND user_id=$3))`,[request.ticket_id,user.teamIds,user.id])).rowCount)))throw new NotFoundException('That equipment request is unavailable.');
  const ticket=(await this.database.query<{id:string;title:string;description:string;custom_fields:Record<string,unknown>}>(`SELECT id,title,description,custom_fields FROM tickets WHERE id=$1`,[request.ticket_id])).rows[0];
  if(!ticket)throw new NotFoundException('The linked ticket is unavailable.');
  const comments=await this.database.query<{author_name:string;body:string;created_at:Date}>(`SELECT author.display_name AS author_name,comment.body,comment.created_at FROM ticket_comments comment JOIN users author ON author.id=comment.author_id WHERE comment.ticket_id=$1 AND comment.is_internal=false ORDER BY comment.created_at`,[ticket.id]);
  if(namedApprover)await this.database.query(`INSERT INTO ticket_activity(ticket_id,actor_id,event_key,details,visible_to_requester) VALUES($1,$2,'equipment_approval_viewed',$3::jsonb,false)`,[ticket.id,user.id,JSON.stringify({requestId})]);
  return {ticket,comments:comments.rows};
 }

 @Get('requests/:id/attachments/:attachmentId') async approvalAttachment(@CurrentUser() user:AuthUser,@Param('id') requestId:string,@Param('attachmentId') attachmentId:string,@Query('preview') preview:string|undefined,@Res({passthrough:true}) response:{setHeader(name:string,value:string):void}) {
  const request=(await this.database.query<{ticket_id:string;status:string;requester_id:string;approver_ids:string[]}>(`SELECT ticket_id,status,requester_id,approver_ids FROM equipment_requests WHERE id=$1`,[id(requestId)])).rows[0];
  if(!request?.ticket_id || !(request.requester_id===user.id || hasPermission(user,'tickets.view_all') || hasPermission(user,'admin.settings') || (request.status==='pending' && request.approver_ids.includes(user.id)) || (hasPermission(user,'tickets.view_team') && (await this.database.query(`SELECT 1 FROM tickets WHERE id=$1 AND (routed_team_id=ANY($2::uuid[]) OR primary_assignee_id=$3 OR EXISTS(SELECT 1 FROM ticket_co_assignees WHERE ticket_id=$1 AND user_id=$3))`,[request.ticket_id,user.teamIds,user.id])).rowCount)))throw new NotFoundException('That attachment is unavailable.');
  const attachment=(await this.database.query<{storage_key:string;original_name:string;content_type:string;size_bytes:string}>(`SELECT a.storage_key,a.original_name,a.content_type,a.size_bytes::text FROM ticket_attachments a LEFT JOIN ticket_comments c ON c.id=a.comment_id WHERE a.id=$1 AND a.ticket_id=$2 AND (a.comment_id IS NULL OR c.is_internal=false)`,[id(attachmentId),request.ticket_id])).rows[0];
  if(!attachment || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attachment.storage_key))throw new NotFoundException('That attachment is unavailable.');
  const path=resolve(attachmentStorageDirectory,attachment.storage_key);
  if(dirname(path)!==attachmentStorageDirectory || !(await stat(path).catch(()=>null))?.isFile())throw new NotFoundException('That attachment is unavailable.');
  await this.database.query(`INSERT INTO ticket_activity(ticket_id,actor_id,event_key,details,visible_to_requester) VALUES($1,$2,'equipment_approval_attachment_viewed',$3::jsonb,false)`,[request.ticket_id,user.id,JSON.stringify({requestId,attachmentId})]);
  const contentType=safeContentType(attachment.content_type);
  const inline=preview==='true' && ['application/pdf','image/gif','image/jpeg','image/png','image/webp','text/plain'].includes(contentType);
  response.setHeader('X-Content-Type-Options','nosniff');response.setHeader('Cache-Control','private, no-store');response.setHeader('Referrer-Policy','no-referrer');
  if(inline)response.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
  return new StreamableFile(createReadStream(path),{type:contentType,length:Number(attachment.size_bytes),disposition:`${inline?'inline':'attachment'}; filename="attachment"; filename*=UTF-8''${encodeURIComponent(attachment.original_name)}`});
 }

 @Post('assets') async createAsset(@CurrentUser() user:AuthUser,@Body() body:Record<string,unknown>) {
  admin(user);const catalogId=id(body.catalogItemId);const assetTag=optionalText(body.assetTag,80);const serial=optionalText(body.serialNumber,120);
  if(!assetTag&&!serial)throw new BadRequestException('Add an asset tag or serial number so this item can be identified.');
  const item=await this.database.query('SELECT id FROM equipment_catalog WHERE id=$1',[catalogId]);if(!item.rowCount)throw new BadRequestException('Choose an equipment catalog item.');
  if(typeof body.notes!=='string'||body.notes.length>2000)throw new BadRequestException('Notes must be 2,000 characters or fewer.');
  try{return (await this.database.query(`INSERT INTO equipment_assets(catalog_item_id,asset_tag,serial_number,purchase_date,warranty_expires,notes) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,status`,[catalogId,assetTag,serial,optionalDate(body.purchaseDate),optionalDate(body.warrantyExpires),body.notes.trim()])).rows[0];}
  catch(error){if((error as {code?:string}).code==='23505')throw new ConflictException('That asset tag or serial number is already in use.');throw error;}
 }
 @Post('assets/:id/assign') async assignAsset(@CurrentUser() user:AuthUser,@Param('id') assetId:string,@Body() body:Record<string,unknown>) {
  admin(user);const asset=id(assetId);const assignee=id(body.userId);const person=await this.database.query('SELECT id FROM users WHERE id=$1 AND is_active=true',[assignee]);if(!person.rowCount)throw new BadRequestException('Choose an active account.');
  const result=await this.database.query(`UPDATE equipment_assets SET status='assigned',assigned_user_id=$2,assigned_at=now(),updated_at=now() WHERE id=$1 AND status='available' RETURNING id,status,assigned_user_id`,[asset,assignee]);
  if(!result.rows[0])throw new ConflictException('This item is no longer available. Refresh the inventory and try again.');return result.rows[0];
 }
 @Post('assets/:id/return') async returnAsset(@CurrentUser() user:AuthUser,@Param('id') assetId:string) {
  admin(user);const result=await this.database.query(`UPDATE equipment_assets SET status='available',assigned_user_id=NULL,assigned_at=NULL,updated_at=now() WHERE id=$1 AND status='assigned' RETURNING id,status`,[id(assetId)]);
  if(!result.rows[0])throw new ConflictException('Only assigned items can be returned.');return result.rows[0];
 }
 @Patch('assets/:id/status') async updateAssetStatus(@CurrentUser() user:AuthUser,@Param('id') assetId:string,@Body() body:Record<string,unknown>) {
  admin(user);if(body.status!=='repair'&&body.status!=='retired'&&body.status!=='available')throw new BadRequestException('Choose available, repair, or retired.');
  const next=body.status;const result=await this.database.query(`UPDATE equipment_assets SET status=$2,assigned_user_id=NULL,assigned_at=NULL,updated_at=now() WHERE id=$1 AND status<>'assigned' RETURNING id,status`,[id(assetId),next]);
  if(!result.rows[0])throw new ConflictException('Return an assigned item before changing its status.');return result.rows[0];
 }
 @Post('catalog') async catalog(@CurrentUser() user:AuthUser,@Body() body:Record<string,unknown>) {
  admin(user); const price=Number(body.price ?? 0); if(!Number.isFinite(price)||price<0||price>9999999999) throw new BadRequestException('Invalid price.');
  const threshold=Number(body.approvalMinimum ?? 0);
  if(!Number.isFinite(threshold)||threshold<0||threshold>9999999999 || (body.approvalRequired!==undefined && typeof body.approvalRequired!=='boolean') || (body.approverIds!==undefined && !Array.isArray(body.approverIds)) || (body.approvalRequesterIds!==undefined && !Array.isArray(body.approvalRequesterIds))) throw new BadRequestException('Enter valid approval rules.');
  const approvers=[...new Set((body.approverIds as unknown[] | undefined ?? []).map(id))];
  const requesters=[...new Set((body.approvalRequesterIds as unknown[] | undefined ?? []).map(id))];
  const people=[...new Set([...approvers,...requesters])];
  const active=await this.database.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) AND is_active=true',[people]);
  if(active.rows.length!==people.length)throw new BadRequestException('Choose active people.');
  const requestCategoryKey = typeof body.requestCategoryKey === 'string' ? text(body.requestCategoryKey,40) : 'equipment_request';
  const category=await this.database.query('SELECT key FROM ticket_categories WHERE key=$1 AND is_active=true',[requestCategoryKey]);
  if(!category.rowCount)throw new BadRequestException('Choose an active ticket form for this equipment type.');
  return (await this.database.query('INSERT INTO equipment_catalog(name,description,price,approval_required,approval_minimum,approver_ids,options,approval_requester_ids,request_category_key) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9) RETURNING *',[text(body.name,100),typeof body.description==='string'?body.description.slice(0,2000):'',price,body.approvalRequired!==false,threshold,approvers,JSON.stringify(options(body.options)),requesters,requestCategoryKey])).rows[0];
 }
 @Patch('catalog/:id') async availability(@CurrentUser() user:AuthUser,@Param('id') item:string,@Body() body:Record<string,unknown>) {admin(user); if(typeof body.available!=='boolean')throw new BadRequestException(); await this.database.query('UPDATE equipment_catalog SET available=$2 WHERE id=$1',[id(item),body.available]); return {ok:true};}
 @Patch('catalog/:id/details') async details(@CurrentUser() user:AuthUser,@Param('id') item:string,@Body() body:Record<string,unknown>) {
  admin(user); const name=text(body.name,100); const price=Number(body.price);
  if(!Number.isFinite(price)||price<0||price>9999999999 || typeof body.description!=='string' || body.description.length>2000)throw new BadRequestException('Enter valid equipment details.');
  const itemOptions=body.options===undefined ? null : JSON.stringify(options(body.options));
  const result=await this.database.query('UPDATE equipment_catalog SET name=$2,description=$3,price=$4,options=COALESCE($5::jsonb,options) WHERE id=$1 RETURNING *',[id(item),name,body.description.trim(),price,itemOptions]);
  if(!result.rows[0])throw new NotFoundException('Equipment item not found.'); return result.rows[0];
 }
 @Patch('catalog/:id/rules') async rules(@CurrentUser() user:AuthUser,@Param('id') item:string,@Body() body:Record<string,unknown>) {
  admin(user); const threshold=Number(body.approvalMinimum); if(!Number.isFinite(threshold)||threshold<0||threshold>9999999999||typeof body.approvalRequired!=='boolean'||!Array.isArray(body.approverIds)||(body.approvalRequesterIds!==undefined&&!Array.isArray(body.approvalRequesterIds)))throw new BadRequestException('Enter valid approval rules.');
  const approvers=[...new Set(body.approverIds.map(id))];
  const requesters=body.approvalRequesterIds===undefined ? null : [...new Set((body.approvalRequesterIds as unknown[]).map(id))];
  const people=[...new Set([...approvers,...(requesters??[])])];
  const active=await this.database.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) AND is_active=true',[people]);
  if(active.rows.length!==people.length)throw new BadRequestException('Choose active people.');
  await this.database.query('UPDATE equipment_catalog SET approval_required=$2,approval_minimum=$3,approver_ids=$4,approval_requester_ids=COALESCE($5::uuid[],approval_requester_ids) WHERE id=$1',[id(item),body.approvalRequired,threshold,approvers,requesters]);return {ok:true};
 }
 @Post('requests') async request(@CurrentUser() user:AuthUser,@Body() body:Record<string,unknown>) {
  return this.database.transaction(async () => {
  const item=(await this.database.query('SELECT * FROM equipment_catalog WHERE id=$1 AND available=true',[id(body.itemId)])).rows[0];
  if(!item)throw new BadRequestException('This equipment is unavailable.');
  const itemOptions=options(item.options);
  const selectedOption=body.option===undefined ? '' : text(body.option,100);
  const otherOption=selectedOption==='Other'?text(body.otherOption,100):'';
  if((selectedOption!=='Other'&&itemOptions.length&&!itemOptions.includes(selectedOption)) || (selectedOption!=='Other'&&!itemOptions.length&&selectedOption))throw new BadRequestException('Choose an available equipment option.');
  const recordedOption=selectedOption==='Other'?`Other: ${otherOption}`:selectedOption;
  const justification=text(body.justification,4000);
  const quantity=Number((body.customFields as Record<string,unknown>|undefined)?.quantity??1);
  if(!Number.isInteger(quantity)||quantity<1||quantity>1000)throw new BadRequestException('Quantity must be between 1 and 1000.');
  const customFields: Record<string,string|number> = body.customFields && typeof body.customFields==='object'&&!Array.isArray(body.customFields) ? {...body.customFields as Record<string,string|number>} : {};
  if('itemName' in customFields) customFields.itemName=item.name;
  if('businessReason' in customFields) customFields.businessReason=justification;
  const description=recordedOption ? `${justification}\n\nSelected option: ${recordedOption}` : justification;
  const ticket=await this.tickets.create(user,{workspace:'requester',title:'Equipment request: '+item.name,description,categoryKey:item.request_category_key??'equipment_request',priorityKey:'normal',customFields});
  const requesterRules:string[]=item.approval_requester_ids??[];
  const needsApproval=item.approval_required && Number(item.price)*quantity>=Number(item.approval_minimum) && (!requesterRules.length||requesterRules.includes(user.id));
  const request=(await this.database.query(`INSERT INTO equipment_requests(requester_id,item_id,justification,status,ticket_id,approver_ids,item_name,selected_option) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[user.id,item.id,justification,needsApproval?'pending':'approved',ticket.id,item.approver_ids,item.name,recordedOption])).rows[0];
  if(request.status==='pending')await this.database.query("INSERT INTO ticket_activity(ticket_id,actor_id,event_key,details,visible_to_requester) VALUES($1,$2,'equipment_approval_requested',$3::jsonb,false)",[ticket.id,user.id,JSON.stringify({requestId:request.id})]);
  if(request.status==='pending')await this.database.afterCommit(async()=>{
    const recipients=await this.database.query<{email:string}>(`SELECT DISTINCT u.email FROM users u WHERE u.is_active=true AND u.email_notifications=true AND u.id<>$2 AND (u.id=ANY($1::uuid[]) OR EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND r.permissions @> '["admin.settings"]'::jsonb))`,[item.approver_ids,user.id]);
    for(const recipient of recipients.rows)await this.sendEmail({to:recipient.email,subject:'Equipment approval requested',text:user.displayName+' requested '+item.name+'. Open Equipment requests in HelpDesk to approve or decline.'});
  });
  return request;
  });
 }

 @Post('requests/other') async otherRequest(@CurrentUser() user:AuthUser,@Body() body:Record<string,unknown>) {
  const justification=text(body.justification,4000);
  const customFields:Record<string,string|number>=body.customFields&&typeof body.customFields==='object'&&!Array.isArray(body.customFields)?{...body.customFields as Record<string,string|number>}:{};
  if('itemName' in customFields)customFields.itemName='Other equipment';
  if('businessReason' in customFields)customFields.businessReason=justification;
  return this.database.transaction(async()=>{
   const ticket=await this.tickets.create(user,{workspace:'requester',title:'Equipment request: Other equipment',description:justification,categoryKey:'equipment_request',priorityKey:'normal',customFields});
   const request=(await this.database.query(`INSERT INTO equipment_requests(requester_id,item_id,justification,status,ticket_id,approver_ids,item_name,selected_option) VALUES($1,NULL,$2,'pending',$3,'{}'::uuid[],'Other equipment','Other') RETURNING *`,[user.id,justification,ticket.id])).rows[0];
   await this.database.query("INSERT INTO ticket_activity(ticket_id,actor_id,event_key,details,visible_to_requester) VALUES($1,$2,'equipment_approval_requested',$3::jsonb,false)",[ticket.id,user.id,JSON.stringify({requestId:request.id})]);
   await this.database.afterCommit(async()=>{
    const recipients=await this.database.query<{email:string}>(`SELECT DISTINCT u.email FROM users u WHERE u.is_active=true AND u.email_notifications=true AND u.id<>$1 AND EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND r.permissions @> '["admin.settings"]'::jsonb)`,[user.id]);
    for(const recipient of recipients.rows)await this.sendEmail({to:recipient.email,subject:'Other equipment approval requested',text:user.displayName+' requested equipment that is not in the catalog. Open Equipment requests in HelpDesk to review it.'});
   });
   return request;
  });
 }
 @Patch('requests/:id') async update(@CurrentUser() user:AuthUser,@Param('id') requestId:string,@Body() body:Record<string,unknown>) {
  return this.database.transaction(async client=>{
   const requestKey=id(requestId);
   const reference=(await client.query<{ticket_id:string|null}>('SELECT ticket_id FROM equipment_requests WHERE id=$1',[requestKey])).rows[0];
   if(!reference)throw new NotFoundException('Request not found.');
   const linked=reference.ticket_id ? (await client.query<{state_group:string;status_key:string}>(`SELECT status.state_group,status.key AS status_key FROM tickets ticket JOIN ticket_statuses status ON status.id=ticket.status_id WHERE ticket.id=$1 FOR UPDATE OF ticket`,[reference.ticket_id])).rows[0] : null;
   const row=(await client.query('SELECT * FROM equipment_requests WHERE id=$1 FOR UPDATE',[requestKey])).rows[0]; if(!row)throw new NotFoundException('Request not found.');
   const next=String(body.status); const transitions:Record<string,string[]>={pending:['approved','declined'],approved:['ordered'],ordered:['setup'],setup:['delivered'],delivered:['confirmed']};
   if(!transitions[row.status]?.includes(next))throw new BadRequestException('Invalid fulfillment transition.');
   if(row.ticket_id && (!linked || ['resolved','closed','cancelled'].includes(linked.state_group)))throw new ConflictException('The linked ticket is no longer active. Reconcile the ticket before changing equipment fulfillment.');
   if(row.status==='pending'&&row.requester_id===user.id)throw new ForbiddenException('A different person must approve this request.');
   if(next==='confirmed'){if(row.requester_id!==user.id)throw new ForbiddenException();} else if(row.status==='pending'){if(!hasPermission(user,'admin.settings')&&!row.approver_ids.includes(user.id))throw new ForbiddenException();} else {if(!hasPermission(user,'tickets.edit')||!row.ticket_id)throw new ForbiddenException(); await this.tickets.get(user,hasPermission(user,'tickets.view_all')?'admin':'agent',row.ticket_id);}
   const updated=(await client.query('UPDATE equipment_requests SET status=$2, decision_note=$3, updated_by=$4, updated_at=now() WHERE id=$1 RETURNING *',[requestId,next,typeof body.note==='string'?body.note.slice(0,2000):'',user.id])).rows[0];
   if(row.ticket_id) {
    if(next==='declined'||next==='confirmed'){
      const state=next==='declined'?'cancelled':'resolved';
      await client.query(`UPDATE tickets SET status_id=(SELECT id FROM ticket_statuses WHERE key=$2),resolved_at=CASE WHEN $2='resolved' THEN now() ELSE NULL END,cancelled_at=CASE WHEN $2='cancelled' THEN now() ELSE NULL END,closed_at=NULL,updated_at=now() WHERE id=$1`,[row.ticket_id,state]);
      await client.query('UPDATE ticket_wait_periods SET ended_at=now() WHERE ticket_id=$1 AND ended_at IS NULL',[row.ticket_id]);
      await client.query(`INSERT INTO ticket_activity(ticket_id,actor_id,event_key,details,visible_to_requester) VALUES($1,$2,'ticket_status_changed',$3::jsonb,true)`,[row.ticket_id,user.id,JSON.stringify({from:linked?.status_key,to:state,source:'equipment_request'})]);
      if(next==='confirmed'&&this.ticketNotifications)await this.database.afterCommit(async()=>this.ticketNotifications!.ticketResolved(await this.tickets.get(user,'requester',row.ticket_id)));
    }
    await client.query(`INSERT INTO ticket_activity(ticket_id,actor_id,event_key,details,reason,visible_to_requester) VALUES($1,$2,'equipment_status_changed',$3::jsonb,$4,true)`,[row.ticket_id,user.id,JSON.stringify({from:row.status,to:next}),typeof body.note==='string'?body.note.slice(0,2000):null]);
    await client.query('UPDATE tickets SET updated_at=now() WHERE id=$1',[row.ticket_id]);
    await this.database.afterCommit(async()=>{
      const recipient=(await this.database.query<{email:string}>('SELECT email FROM users WHERE id=$1 AND is_active=true AND email_notifications=true',[row.requester_id])).rows[0];
      if(recipient)await this.sendEmail({to:recipient.email,subject:'Equipment request: '+next,text:'Your equipment request is now '+next+'. Open HelpDesk to view its progress.'});
    });
   }
   return updated;
  });
 }
}
