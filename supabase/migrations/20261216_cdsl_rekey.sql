-- Demat account references are now keyed with CDSL_ACCOUNT_SECRET instead of
-- the service-role key. Run only after the backend carrying that change is
-- live with the secret set: every mailed CDSL statement is then read again
-- and replaces its own period under the new reference. One uploaded by hand
-- must be uploaded again.
update public.broker_email_queue
set status = 'pending', code = null, claimed_at = null, first_attempt_at = null, updated_at = now()
where kind = 'cdsl_cas' and status in ('imported', 'skipped', 'failed');
