-- Phase 3 transaction types. Signs follow the ledger convention
-- (amount > 0 money put into the asset, < 0 money returned to the owner):
--   fd_close      < 0  what the bank paid out when the FD closed or matured
--   withdrawal    < 0  an EPF withdrawal
--   transfer_in   > 0  an EPF balance moved in from another member ID
--   transfer_out  < 0  an EPF balance moved out to another member ID
-- interest (existing type) is > 0: credited to the balance, never paid out.

alter table public.asset_transactions
  drop constraint if exists asset_transactions_txn_type_check;

alter table public.asset_transactions
  add constraint asset_transactions_txn_type_check
  check (txn_type in ('buy', 'sell', 'switch_in', 'switch_out', 'dividend_payout',
                      'dividend_reinvest', 'tax', 'reversal', 'contribution', 'interest', 'fee',
                      'fd_close', 'withdrawal', 'transfer_in', 'transfer_out'));
