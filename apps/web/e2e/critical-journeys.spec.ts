import { expect, test, type Page } from '@playwright/test';

const userId='8402db82-5bf6-4cbd-97e1-36641197635a';
const report={summary:{total:0,open:0,resolved:0,average_hours:null},teams:[],volume:[],sla:null,slaCompliance:null,tickets:[],ticketExportTruncated:false,teamOptions:[],range:{from:'2026-12-01',to:'2026-12-09'}};
async function mockApp(page:Page,permissions:string[],requests:unknown[]=[],linkedTicket?:Record<string,unknown>) {
  await page.route('**/api/**',async(route)=>{
    const url=new URL(route.request().url());
    const path=url.pathname;
    let body:unknown={};let status=200;
    if(path==='/api/setup/status')body={required:false,available:false};
    else if(path==='/api/auth/me')body={user:{id:userId,email:'review@example.test',displayName:'Review User',roles:['custom'],permissions,teamIds:[]}};
    else if(path==='/api/branding')body={branding:{name:'HelpDesk',logoUrl:null,brandColor:null,defaultTheme:'dark'}};
    else if(path==='/api/saved-views')body={savedViews:[],organizationSavedViews:[],customSavedViews:[],disabledOrganizationViewIds:[],isPersonalized:false};
    else if(path==='/api/forms')body={categories:[]};
    else if(path==='/api/tickets')body={tickets:[]};
    else if(path===`/api/tickets/${linkedTicket?.id}` && linkedTicket)body={ticket:{...linkedTicket,comments:[],attachments:[],activity:[],followers:[]}};
    else if(path==='/api/dashboard')body={summary:{open:0,waiting:0,unassigned:0,highPriority:0,resolvedToday:0,resolvedThisMonth:0,following:0},volume:[],priorities:[],activity:[],teams:[],sla:null};
    else if(path==='/api/notifications')body={notifications:[]};
    else if(path==='/api/equipment')body={catalog:[],requests,approvers:[],assets:[]};
    else if(path==='/api/dashboard/reports')body=report;
    else if(path==='/api/admin/people')body={users:[],roleOptions:[],invitations:[],smtpConfigured:false};
    else if(path==='/api/auth/remember-account')body={ok:true};
    else {status=404;body={message:'Not found'};}
    await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  });
}

test('empty equipment catalog still offers Other at narrow and wide widths',async({page})=>{
  await mockApp(page,['tickets.view_own','tickets.create']);
  for(const width of [320,375,390,768,1280]) {
    await page.setViewportSize({width,height:800});
    await page.goto('/?workspace=requester&page=Equipment');
    await expect(page.getByRole('button',{name:'Request other equipment'})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  }
});

test('report validation keeps the last result visible and explains the error',async({page})=>{
  await mockApp(page,['tickets.view_team']);
  await page.goto('/?workspace=agent&page=Reports');
  await expect(page.getByRole('heading',{name:'Reports'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Team workload'})).toBeVisible();
  await page.getByLabel('Date from').fill('2026-12-09');
  await page.getByLabel('Date to').fill('2026-12-01');
  await expect(page.getByRole('alert')).toContainText('valid report date range');
  await expect(page.getByRole('heading',{name:'Team workload'})).toBeVisible();
});

test('custom account manager sees People and stable page URL',async({page})=>{
  await mockApp(page,['tickets.view_all','admin.people']);
  await page.goto('/?workspace=admin&page=People%20%26%20roles');
  await expect(page.getByRole('heading',{name:'People & roles'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Add person'})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading',{name:'People & roles'})).toBeVisible();
});

test('new staff pages fit mobile widths and their controls stay reachable',async({page})=>{
  await mockApp(page,['tickets.view_all','tickets.view_team','tickets.create','tickets.edit','admin.people','admin.roles']);
  for(const width of [320,375,390,768,1280]) {
    await page.setViewportSize({width,height:800});
    for(const [workspace,screen,heading] of [
      ['agent','Reports','Reports'],
      ['admin','People & roles','People & roles'],
      ['admin','Roles & permissions','Roles & permissions'],
    ]) {
      await page.goto(`/?workspace=${workspace}&page=${encodeURIComponent(screen)}`);
      await expect(page.getByRole('heading',{name:heading,exact:true})).toBeVisible();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),`${screen} at ${width}px`).toBe(true);
    }
  }
});

test('create dialog keeps keyboard focus and restores it on close',async({page})=>{
  await mockApp(page,['tickets.view_all','admin.people']);
  await page.setViewportSize({width:390,height:800});
  await page.goto('/?workspace=admin&page=People%20%26%20roles');
  const add=page.getByRole('button',{name:'Add person'});
  await add.focus();
  await page.keyboard.press('Enter');
  const dialog=page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(()=>Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(add).toBeFocused();
});

test('staff ticket link opens in the permitted workspace after reload',async({page})=>{
  const id='048c0ba4-327f-440e-a0d2-f1a5162a3a99';
  const ticket={id,ticketNumber:'42',title:'Linked equipment request',description:'Work laptop',requesterId:userId,requesterName:'Review User',categoryKey:'equipment_request',categoryName:'Equipment request',priorityKey:'normal',priorityName:'Normal',statusKey:'new',statusName:'New',statusGroup:'new',teamId:id,teamKey:'it',teamName:'IT Support',assigneeId:null,assigneeName:null,isPrimaryAssignee:false,isFollowing:false,isCoAssignee:false,customFields:{},createdAt:'2026-12-09T12:00:00.000Z',updatedAt:'2026-12-09T12:00:00.000Z'};
  await mockApp(page,['tickets.view_team'],[],ticket);
  await page.goto(`/?workspace=agent&page=Reports&ticket=${id}`);
  await expect(page.getByText('Linked equipment request',{exact:true}).first()).toBeVisible();
  await expect(page).toHaveURL(/workspace=agent/);
  await page.reload();
  await expect(page.getByText('Linked equipment request',{exact:true}).first()).toBeVisible();
});

test('notification drawer keeps long ticket titles readable and allows marking read',async({page})=>{
  await mockApp(page,['tickets.view_own']);
  const longTitle='A very long equipment request title that should stay inside the notification panel on a narrow screen';
  let read=false;
  await page.route('**/api/notifications*',async(route)=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({notifications:[{id:'notification-1',ticketId:'048c0ba4-327f-440e-a0d2-f1a5162a3a99',ticketNumber:'42',title:longTitle,eventKey:'ticket_status_changed',actorName:'Support Agent',createdAt:'2026-12-09T12:00:00.000Z',readAt:read?'2026-12-09T12:05:00.000Z':null}]})}));
  await page.route('**/api/notifications/read',async(route)=>{read=true;await route.fulfill({status:200,contentType:'application/json',body:'{"ok":true}'});});
  await page.setViewportSize({width:375,height:800});
  await page.goto('/?workspace=requester&page=My%20requests');
  await page.getByRole('button',{name:'Notifications'}).click();
  await expect(page.getByRole('complementary',{name:'Notifications'})).toBeVisible();
  await expect(page.getByText('1 unread')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  await page.screenshot({path:test.info().outputPath('notification-panel.png')});
  await page.getByRole('button',{name:`Mark ${longTitle} notification as read`}).click();
  await expect(page.getByText('All caught up')).toBeVisible();
});

test('overview stays visible while its background refresh is pending',async({page})=>{
  await mockApp(page,['tickets.view_team']);
  let calls=0;
  let release:()=>void=()=>{};
  const pending=new Promise<void>((resolve)=>{release=resolve;});
  await page.route('**/api/dashboard?workspace=agent',async(route)=>{
    calls+=1;
    if(calls>1)await pending;
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({summary:{open:2,waiting:0,unassigned:0,highPriority:0,resolvedToday:0,resolvedThisMonth:0,following:0},volume:[],priorities:[],activity:[],teams:[],sla:null})});
  });
  try {
    await page.goto('/?workspace=agent&page=Overview');
    await expect(page.locator('.metric-card').first()).toBeVisible();
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await expect.poll(()=>calls).toBeGreaterThan(1);
    await expect(page.locator('.metric-card').first()).toBeVisible();
    await expect(page.getByText('Loading overview…')).toHaveCount(0);
  } finally { release(); }
});
