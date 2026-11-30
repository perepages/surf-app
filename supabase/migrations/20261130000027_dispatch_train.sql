-- GitHub starts the scheduled "Nightly train" workflow ~10 h late (around 13:00 UTC instead of
-- 03:23). Like migration 22 does for "Hourly collect", Supabase now starts it: every night at
-- 03:23 UTC, pg_cron calls GitHub's "run workflow" API (workflow_dispatch) through pg_net.
-- GitHub's own 03:23 schedule stays as a backup: train.yml skips that run when a run started
-- from here (or from the button) already succeeded in the last 20 hours.
--
-- Uses the SAME Vault secret as migration 22 (`github_actions_token`, fine-grained, only
-- perepages/surf-app, "Actions: Read and write"; expires 2027-11-26). Nothing new to create.
--
-- Check it works (pg_net keeps answers ~6 h; 204 = GitHub started the run):
--   select public.dispatch_train();   -- start one now (a real nightly run: trains + predicts)
--   select id, status_code, left(content, 200), created from net._http_response order by id desc limit 5;
--   select jobname, schedule, active from cron.job;
-- Stop it:  select cron.unschedule('dispatch-train');
-- Safe to run again.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create or replace function public.dispatch_train()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  token text;
begin
  select decrypted_secret into token from vault.decrypted_secrets where name = 'github_actions_token';
  if token is null or token = '' then
    raise exception 'Vault secret github_actions_token is missing (see migration 22)';
  end if;
  return net.http_post(
    url := 'https://api.github.com/repos/perepages/surf-app/actions/workflows/train.yml/dispatches',
    body := jsonb_build_object('ref', 'main'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || token,
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'surf-app-scheduler',
      'Content-Type', 'application/json'),
    timeout_milliseconds := 10000
  );
end;
$$;

revoke all on function public.dispatch_train() from public, anon, authenticated;
grant execute on function public.dispatch_train() to service_role;

-- Every night at 03:23 UTC (04:23 in Spanish winter, 05:23 in summer). Re-running replaces it.
select cron.schedule('dispatch-train', '23 3 * * *', 'select public.dispatch_train()');
