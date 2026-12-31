-- The requester signs every request: tyre, car wash, maintenance invoice and petty cash transaction
-- now have a requester signature too (leave got one in 9800). The action history shows it on Submitted
-- (request_actions reads requester_signature).

alter table public.tyre_requests add column if not exists requester_signature jsonb;
alter table public.wash_requests add column if not exists requester_signature jsonb;
alter table public.maintenance_invoices add column if not exists requester_signature jsonb;
alter table public.petty_cash_transactions add column if not exists requester_signature jsonb;
