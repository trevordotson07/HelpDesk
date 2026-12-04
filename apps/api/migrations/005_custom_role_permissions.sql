ALTER TABLE roles ADD COLUMN description text;

UPDATE roles
SET description = CASE key
  WHEN 'requester' THEN 'Create and follow personal support requests.'
  WHEN 'agent' THEN 'Work tickets routed to assigned teams.'
  WHEN 'admin' THEN 'Manage the organization and all tickets.'
  ELSE description
END;

UPDATE roles SET permissions = '[]'::jsonb
WHERE jsonb_typeof(permissions) <> 'array';

UPDATE roles SET permissions = '[
  "tickets.view_own", "tickets.create", "tickets.reply", "tickets.reopen", "tickets.upload"
]'::jsonb WHERE key = 'requester';

UPDATE roles SET permissions = '[
  "tickets.view_team", "tickets.reply", "tickets.internal_note", "tickets.claim",
  "tickets.assign", "tickets.edit", "tickets.change_status", "tickets.reopen",
  "tickets.manage_followers", "tickets.upload"
]'::jsonb WHERE key = 'agent';

UPDATE roles SET permissions = '[
  "tickets.view_own", "tickets.view_team", "tickets.view_all", "tickets.create",
  "tickets.reply", "tickets.internal_note", "tickets.claim", "tickets.assign",
  "tickets.edit", "tickets.change_status", "tickets.reopen", "tickets.manage_followers",
  "tickets.upload", "admin.people", "admin.roles", "admin.forms",
  "admin.settings", "admin.branding"
]'::jsonb WHERE key = 'admin';

ALTER TABLE roles ALTER COLUMN permissions SET DEFAULT '[]'::jsonb;
