// This relation runs under the caller's tenant RLS. A different membership,
// conflicting email, or placeholder identity prevents an automatic merge.
export const leadAliases = `(
  WITH identities AS (
    SELECT l.*, lower(regexp_replace(trim(name), '[[:space:]]+', ' ', 'g')) AS person,
      regexp_replace(mobile_normalized, '^(91|0)(?=[0-9]{10}$)', '') AS phone_key
    FROM callflow_leads l WHERE deleted_at IS NULL
  ), checked AS (
    SELECT i.*, CASE WHEN assigned_membership_id IS NULL OR phone_key IS NULL
      OR length(phone_key)<10 OR person IN ('unknown','unknown number','unnamed','unnamed lead')
      OR person !~ '[[:alpha:]]'
      OR min(nullif(lower(trim(email_normalized)),'')) OVER customer <>
         max(nullif(lower(trim(email_normalized)),'')) OVER customer THEN id END AS isolated
    FROM identities i WINDOW customer AS (PARTITION BY tenant_id,assigned_membership_id,phone_key,person)
  )
  SELECT c.*, first_value(id) OVER (PARTITION BY tenant_id,assigned_membership_id,phone_key,person,isolated
      ORDER BY CASE stage WHEN 'won' THEN 6 WHEN 'lost' THEN 5 WHEN 'proposal' THEN 4
      WHEN 'qualified' THEN 3 WHEN 'warm' THEN 3 WHEN 'hot' THEN 3 WHEN 'contacted' THEN 1
      WHEN 'new' THEN 0 WHEN 'new_leads' THEN 0 ELSE 2 END DESC,id) AS primary_id
  FROM checked c
)`;

export const customerLeads = `(
  SELECT l.id,l.tenant_id,l.name,l.mobile_normalized,l.email_normalized,l.company_name,l.city,
    l.description,l.source,l.quality,l.score,l.assigned_membership_id,l.next_action_type,
    CASE WHEN l.stage IN ('new','new_leads') AND g.has_connection AND g.opted_out_at IS NULL
      THEN 'contacted' ELSE l.stage END AS stage,
    g.created_at,g.updated_at,g.first_contacted_at,g.last_contacted_at,g.next_action_at,g.opted_out_at,l.deleted_at
  FROM callflow_leads l JOIN (
    SELECT tenant_id,primary_id,min(created_at) created_at,max(updated_at) updated_at,
      min(first_contacted_at) first_contacted_at,max(last_contacted_at) last_contacted_at,
      min(next_action_at) next_action_at,min(opted_out_at) opted_out_at,
      bool_or(EXISTS (SELECT 1 FROM callflow_call_events e WHERE e.tenant_id=a.tenant_id AND e.lead_id=a.id
        AND e.salesperson_membership_id=a.assigned_membership_id AND e.result='connected')) AS has_connection
    FROM ${leadAliases} a GROUP BY tenant_id,primary_id
  ) g ON g.tenant_id=l.tenant_id AND g.primary_id=l.id
)`;
