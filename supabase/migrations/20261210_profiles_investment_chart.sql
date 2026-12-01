-- The owner's default for the investment growth charts: {"period": "1Y", "view": "net_worth"}.
alter table public.profiles add column if not exists investment_chart jsonb;
