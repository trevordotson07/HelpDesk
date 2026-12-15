import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const base='http://127.0.0.1:5199';
const root=process.cwd();
const output=resolve(root,'apps/web/public/guides');
await mkdir(output,{recursive:true});
const server=spawn(process.execPath,[resolve(root,'apps/web/node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5199','--strictPort'],{cwd:resolve(root,'apps/web'),stdio:'ignore'});
let browser;
try{
  for(let i=0;i<100;i++){try{if((await fetch(base)).ok)break;}catch{} await new Promise(r=>setTimeout(r,200));}
  browser=await chromium.launch(process.env.GUIDE_BROWSER==='chromium'?{}:{channel:'msedge'});
  const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,colorScheme:'dark',reducedMotion:'reduce'});
  const page=await context.newPage();
  page.on("pageerror",error=>console.error("Page error:",error.stack));
  const id='8402db82-5bf6-4cbd-97e1-36641197635a';
  const ticket={id:'048c0ba4-327f-440e-a0d2-f1a5162a3a99',ticketNumber:'1042',title:'Set up a workstation for the design team',description:'A new workstation is needed for the design team.',requesterId:id,requesterName:'Alex Morgan',categoryKey:'equipment_request',categoryName:'Equipment request',priorityKey:'normal',priorityName:'Normal',statusKey:'new',statusName:'New',statusGroup:'new',teamId:id,teamKey:'it',teamName:'IT Support',assigneeId:null,assigneeName:null,isPrimaryAssignee:false,isFollowing:false,isCoAssignee:false,customFields:{},createdAt:'2026-12-09T12:00:00.000Z',updatedAt:'2026-12-09T12:00:00.000Z'};
  const permissions=['tickets.view_own','tickets.view_team','tickets.view_all','tickets.create','tickets.reply','tickets.internal_note','tickets.claim','tickets.assign','tickets.edit','tickets.change_status','tickets.reopen','tickets.upload','tickets.manage_followers','admin.settings','admin.people','admin.roles','admin.teams','admin.forms','admin.branding','admin.saved_replies','knowledge.draft','knowledge.publish'];
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url()), path=url.pathname;
    let body={};
    if(path==='/api/setup/status')body={required:false,available:false};
    else if(path==='/api/auth/me')body={user:{id,email:'alex@example.test',displayName:'Alex Morgan',roles:['admin','agent','requester'],permissions,teamIds:[id]}};
    else if(path==='/api/branding')body={branding:{name:'HelpDesk',defaultTheme:'dark'}};
    else if(path==='/api/tutorials')body={guides:['requester','agent','admin'].map(guide=>({guide,outcome:'completed'}))};
    else if(path==='/api/saved-views')body={savedViews:[],organizationSavedViews:[],customSavedViews:[],disabledOrganizationViewIds:[],isPersonalized:false};
    else if(path==='/api/forms')body={categories:[]};
    else if(path==='/api/tickets/page')body={tickets:[ticket],total:1};
    else if(path==='/api/dashboard')body={summary:{open:1,waiting:0,unassigned:1,highPriority:0,resolvedToday:0,resolvedThisMonth:0,following:0},volume:[],priorities:[],activity:[],teams:[],sla:null};
    else if(path==='/api/notifications')body={notifications:[]};
    else if(path==='/api/equipment')body={catalog:[{id,name:'Laptop',description:'Standard workstation',available:true,available_assets:3,approval_required:false,options:[]}],requests:[],approvers:[],assets:[]};
    else if(path==='/api/knowledge')body={articles:[{id,title:'Getting connected to Wi-Fi',body:'Connect to the organization network.',category_name:'Networking',audience:'requester',status:'published',author_id:id,author_name:'Alex Morgan',updated_at:ticket.updatedAt}]};
    else if(path==='/api/knowledge/categories')body={categories:[]};
    else if(path==='/api/admin/people')body={users:[{id,displayName:'Alex Morgan',email:'alex@example.test',roles:['admin'],isActive:true,createdAt:ticket.createdAt,lastLoginAt:ticket.updatedAt},{id:ticket.id,displayName:'Jordan Lee',email:'jordan@example.test',roles:['agent'],isActive:true,createdAt:ticket.createdAt,lastLoginAt:ticket.updatedAt}],roleOptions:[],invitations:[],smtpConfigured:false};
    else if(path==='/api/admin/updates')body={installedVersion:'0.3.0-beta.3',channel:'stable',automatic:true,emailEnabled:false,checkedAt:'2026-12-14T12:00:00Z',attemptedAt:'2026-12-14T12:00:00Z',error:null,available:false,release:null};
    else if(path==='/api/admin/inbound-mail')body={total:0,messages:[],polling:null};
    else if(path==='/api/admin/notification-deliveries')body={counts:[],failures:[]};
    else if(path==='/api/admin/integrations/teams')body={configured:false,events:{}};
    else if(path==='/api/admin/branding')body={branding:{name:'HelpDesk',logoUrl:null,brandColor:null,defaultTheme:'dark'}};
    else if(path==='/api/admin/operations')body={database:'available',outgoingEmail:'not_configured',teams:'not_configured',inboundEmail:'not_configured',inboundMailStatus:{lastStatus:null,lastCheckedAt:null,pending:0},deliveryQueue:{emailPending:0,emailFailed:0,teamsPending:0,teamsFailed:0},backup:{status:'unknown',checkedAt:null,latestSnapshotAt:null}};
    else if(path==='/api/admin/settings')body={settings:{appBaseUrl:'http://localhost:8080',emailTemplates:{},notificationRules:{newTickets:true,publicReplies:true,resolved:true,closed:true},autoClose:{resolvedHours:24,cancelledHours:24},retention:{ticketInfoDays:null,attachmentDays:null,auditLogDays:null},businessCalendar:{mode:'continuous',timeZone:'UTC',weeklyHours:Object.fromEntries(['monday','tuesday','wednesday','thursday','friday','saturday','sunday'].map(d=>[d,{enabled:true,opensAt:'09:00',closesAt:'17:00'}])),closures:[]},sla:{enabled:false,pauseWhileWaiting:true,notifyAtRisk:false,notifyBreached:false,responseMinutes:60,resolutionMinutes:480,warningMinutes:30},satisfaction:{enabled:true},accountAccess:{signupMode:'invite_only',allowedEmailDomains:[]},mfa:{requiredRoles:[]}},smtpConfigured:false,mfaConfigured:false,availableMfaRoles:[]};
    else if(path==='/api/admin/teams')body={teams:[{id,name:'IT Support',key:'it-support',description:'General support',isActive:true,isDefault:true,memberIds:[id]}],agents:[]};
    else if(path==='/api/dashboard/reports')body={summary:{total:1,open:1,resolved:0,average_hours:null},teams:[{name:'IT Support',total:1,open:1,unassigned:1}],volume:[],sla:null,slaCompliance:null,tickets:[],ticketExportTruncated:false,teamOptions:[],range:{from:'2026-11-16',to:'2026-12-15'}};
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
  });
  const screens=[
    ['getting-started','requester','My requests','My requests'],
    ['create-request','requester','My requests','My requests'],
    ['equipment','requester','Equipment','Equipment requests'],
    ['ticket-queue','agent','All team tickets','All team tickets'],
    ['saved-views','agent','Saved views','Saved views'],
    ['people','admin','People & roles','People & roles'],
    ['teams','admin','Teams & routing','Teams & routing'],
    ['settings','admin','Settings','Settings'],
    ['help-center','agent','Help center','Help center'],
    ['reports','agent','Reports','Reports']
  ];
  for(const [name,workspace,screen,heading] of screens){
    await page.goto(`${base}/?workspace=${workspace}&page=${encodeURIComponent(screen)}`);
    try{await page.getByRole('heading',{name:heading,exact:true}).first().waitFor({timeout:15000});}catch(error){console.error((await page.locator('body').innerText()).slice(0,1800));throw error;}
    if(name==='create-request'){
      await page.getByRole('button',{name:/New request/i}).first().click();
      await page.getByRole('dialog').waitFor();
    }
    if(name==='settings')await page.getByText('Email notifications',{exact:true}).first().waitFor();
    await page.evaluate(()=>document.fonts.ready);
    await page.mouse.move(1438,898);
    await page.waitForTimeout(500);
    await page.screenshot({path:resolve(output,name+'.png'),animations:'disabled'});
  }
  for(const [name,section] of [['updates','settings-updates'],['backups','settings-operations'],['incoming-mail','settings-inbound-mail'],['notifications','settings-email']]){
    await page.goto(`${base}/?workspace=admin&page=Settings`);
    const card=page.locator('#'+section);
    await card.waitFor();
    await card.locator(':scope > summary').click();
    await card.scrollIntoViewIfNeeded();
    await page.evaluate(()=>document.fonts.ready);
    await page.mouse.move(1438,898);
    await page.waitForTimeout(400);
    await page.screenshot({path:resolve(output,name+'.png'),animations:'disabled'});
  }
  // The setup launcher is rendered from its actual embedded web files with a fictional status response.
  const setup=resolve(root,'apps/setup/web');
  await page.route('**/setup-preview',async route=>route.fulfill({contentType:'text/html',body:(await readFile(resolve(setup,'index.html'),'utf8')).replace('{{.Token}}','fixture')}));
  await page.route('**/assets/styles.css',async route=>route.fulfill({contentType:'text/css',body:await readFile(resolve(setup,'styles.css'),'utf8')}));
  await page.route('**/assets/app.js',async route=>route.fulfill({contentType:'text/javascript',body:await readFile(resolve(setup,'app.js'),'utf8')}));
  await page.route('**/api/status',async route=>route.fulfill({contentType:'application/json',body:JSON.stringify({runtime:{installed:true,composeAvailable:true,engineRunning:true,message:'Docker Compose is ready.'},state:{phase:'ready'},runtimeOffer:{},appUrl:'http://localhost:8080'})}));
  await page.goto(base+'/setup-preview');
  await page.getByText('Walk me through setup').click();
  await page.evaluate(()=>document.fonts.ready);
  await page.mouse.move(1438,898);
  await page.waitForTimeout(500);
  await page.screenshot({path:resolve(output,'setup.png'),animations:'disabled'});
  await context.close();
}finally{await browser?.close();server.kill();}
