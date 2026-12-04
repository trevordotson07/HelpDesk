ALTER TABLE tickets ADD COLUMN first_response_at timestamptz;

CREATE TABLE ticket_wait_periods (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE INDEX ticket_wait_periods_ticket_start_idx ON ticket_wait_periods (ticket_id, started_at);
CREATE UNIQUE INDEX ticket_wait_periods_one_open_idx ON ticket_wait_periods (ticket_id) WHERE ended_at IS NULL;

WITH first_staff_response AS (
  SELECT comment.ticket_id, min(comment.created_at) AS first_response_at
  FROM ticket_comments comment
  JOIN tickets ticket ON ticket.id = comment.ticket_id
  WHERE comment.is_internal = false
    AND comment.author_id <> ticket.requester_id
    AND (
      EXISTS (
        SELECT 1 FROM user_roles user_role
        JOIN roles role ON role.id = user_role.role_id
        WHERE user_role.user_id = comment.author_id
          AND (role.permissions @> '["tickets.view_team"]'::jsonb OR role.permissions @> '["tickets.view_all"]'::jsonb)
      )
      OR ticket.primary_assignee_id = comment.author_id
      OR EXISTS (
        SELECT 1 FROM ticket_co_assignees co_assignee
        WHERE co_assignee.ticket_id = ticket.id AND co_assignee.user_id = comment.author_id
      )
    )
  GROUP BY comment.ticket_id
)
UPDATE tickets ticket
SET first_response_at = response.first_response_at
FROM first_staff_response response
WHERE ticket.id = response.ticket_id;

INSERT INTO ticket_wait_periods (ticket_id, started_at, ended_at)
SELECT start_event.ticket_id,
  start_event.created_at,
  (
    SELECT min(end_event.created_at)
    FROM ticket_activity end_event
    WHERE end_event.ticket_id = start_event.ticket_id
      AND end_event.event_key = 'ticket_status_changed'
      AND end_event.details ->> 'from' = 'waiting_on_requester'
      AND end_event.created_at > start_event.created_at
  ) AS ended_at
FROM ticket_activity start_event
WHERE start_event.event_key = 'ticket_status_changed'
  AND start_event.details ->> 'to' = 'waiting_on_requester';
