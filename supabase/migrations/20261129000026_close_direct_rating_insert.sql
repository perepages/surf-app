-- Apply AFTER app 0.9.0 is live (it sends ratings through /api/rate -> submit_rating, migration
-- 25). From here the public can't insert into ratings directly at all: the only way in is
-- submit_rating(), which needs a request signed by our server after the Turnstile check.
-- Phones still running 0.8.x get a "couldn't save" message until the app updates itself
-- (the service worker does that on the next start). Safe to run again.

revoke all on public.ratings from anon, authenticated;
drop policy if exists "public can insert community ratings" on public.ratings;

-- The per-device / per-network limits now live in submit_rating(); the trigger is not needed.
drop trigger if exists ratings_rate_limit on public.ratings;
drop function if exists public.ratings_rate_limit();
