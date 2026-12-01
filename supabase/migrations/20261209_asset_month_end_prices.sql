-- The last stored price of each asset in each month, for the growth charts.
-- security_invoker applies asset_prices' RLS to the caller, so each owner sees
-- only their own assets' rows.
create or replace view public.asset_month_end_prices
with (security_invoker = true) as
select distinct on (asset_id, date_trunc('month', price_date))
  asset_id,
  to_char(price_date, 'YYYY-MM') as month,
  price_date,
  price,
  currency
from public.asset_prices
order by asset_id, date_trunc('month', price_date), price_date desc;

grant select on public.asset_month_end_prices to authenticated;
