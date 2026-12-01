-- The balance an SMS states after its transaction: a bank account's available
-- balance, or a credit card's available limit. Read by the Investments page.
alter table public.transactions
  add column if not exists available_balance numeric(14,2);
