UPDATE ticket_categories
SET form_definition = '[
  {"key":"itemName","label":"Item requested","type":"text","required":true,"maxLength":120},
  {"key":"quantity","label":"Quantity","type":"number","required":true,"min":1,"max":1000},
  {"key":"businessReason","label":"Business reason","type":"textarea","required":true,"maxLength":1000},
  {"key":"neededBy","label":"Needed by","type":"date","required":false},
  {"key":"deliveryLocation","label":"Delivery location","type":"text","required":false,"maxLength":200}
]'::jsonb,
updated_at = now()
WHERE key = 'equipment_request'
  AND form_definition = '[]'::jsonb;
