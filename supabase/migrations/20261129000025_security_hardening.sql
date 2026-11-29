-- Security hardening after the audit of 2026-11-29 (docs/SECURITY.md). Apply BEFORE releasing
-- app 0.9.0; safe to apply while 0.8.x is live (it only adds things, and the report changes keep
-- the old field names). Migration 26 then closes the old direct rating insert, AFTER the release.
-- Safe to run again.
--
--  1. forecast-files readable by the public (so the Vercel function needs no secret key)
--  2. Storage limits per bucket (size + file types)
--  3. Ratings go through ONE database function, submit_rating(): it validates every field,
--     strips HTML, enforces the device + network limits, and only accepts calls signed by our
--     server (/api/rate, after the Cloudflare Turnstile check). Key: rating_signing_key.
--  4. Public report summaries: aggregates only (median, at least 3 reports), no comments
--  5. Admin through Supabase Auth: admins table, is_admin(), admin_* functions, admin_log

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- 1. forecast-files: public read (the data is the public forecast anyway). Writes stay
--    service-key only (no insert/update/delete policies).
-- ---------------------------------------------------------------------------
drop policy if exists "public can read forecast files" on storage.objects;
create policy "public can read forecast files"
    on storage.objects for select to anon, authenticated
    using (bucket_id = 'forecast-files');

-- ---------------------------------------------------------------------------
-- 2. Storage limits (only the jobs write; this stops a mistake or a bad image from piling up).
-- ---------------------------------------------------------------------------
update storage.buckets set file_size_limit = 1048576, allowed_mime_types = array['image/webp']
 where id = 'snapshots';
update storage.buckets set file_size_limit = 52428800,
       allowed_mime_types = array['application/octet-stream', 'application/json']
 where id = 'models';
update storage.buckets set file_size_limit = 5242880, allowed_mime_types = array['application/json']
 where id = 'forecast-files';

-- ---------------------------------------------------------------------------
-- 3. submit_rating
-- ---------------------------------------------------------------------------
-- Shared with the Vercel function /api/rate (env RATING_SIGNING_KEY, hex). Nobody but this
-- database and that function knows it; the service key can read it once to copy it to Vercel.
create table if not exists public.rating_signing_key (
    id  boolean primary key default true check (id),
    key bytea   not null default extensions.gen_random_bytes(32)
);
insert into public.rating_signing_key (id) values (true) on conflict (id) do nothing;
alter table public.rating_signing_key enable row level security;
revoke all on public.rating_signing_key from public, anon, authenticated, service_role;

create or replace function public.rating_signing_key_hex()
returns text language sql stable security definer set search_path = '' as $$
    select encode(key, 'hex') from public.rating_signing_key
$$;
revoke all on function public.rating_signing_key_hex() from public, anon, authenticated;
grant execute on function public.rating_signing_key_hex() to service_role;

-- Each signed request is accepted once (replay protection); rows older than 10 min are dropped.
create table if not exists public.rating_submit_seen (
    sig_hash bytea primary key,
    at       timestamptz not null default now()
);
alter table public.rating_submit_seen enable row level security;
revoke all on public.rating_submit_seen from public, anon, authenticated;

-- New rule for new rows: comments up to 280 characters (the form's limit). NOT VALID keeps any
-- older row as it is.
alter table public.ratings drop constraint if exists ratings_comment_280;
alter table public.ratings add constraint ratings_comment_280
    check (comment is null or char_length(comment) <= 280) not valid;

create or replace function public.submit_rating(p_rating text, p_ip text, p_ts bigint, p_sig text)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
    device_per_day constant integer := 3;
    ip_per_hour    constant integer := 6;
    ip_per_day     constant integer := 15;
    allowed_keys   constant text[] := array['spot_id', 'surfed_at', 'overall', 'wave_size', 'surface',
        'crowd', 'comment', 'device_id', 'near_beach', 'forecast_shown', 'app_version', 'weather_problem'];
    k         bytea;
    expected  text;
    r         jsonb;
    v_spot    public.spots%rowtype;
    v_surfed  timestamptz;
    v_overall integer;
    v_comment text;
    v_device  text;
    v_hash    bytea;
    recent    integer;
    day_count integer;
begin
    -- a. Only requests signed by /api/rate, within 2 minutes, each accepted once.
    if p_rating is null or p_ip is null or p_ts is null or p_sig is null
       or octet_length(p_rating) > 20000 or char_length(p_ip) > 64 or p_sig !~ '^[0-9a-f]{64}$' then
        raise exception 'bad_request: malformed submission' using errcode = '22023';
    end if;
    if abs(extract(epoch from now()) - p_ts) > 120 then
        raise exception 'bad_request: submission expired' using errcode = '22023';
    end if;
    select key into k from rating_signing_key;
    expected := encode(extensions.hmac(convert_to(p_ts::text || '|' || p_ip || '|' || p_rating, 'UTF8'),
                                       k, 'sha256'), 'hex');
    if expected <> p_sig then
        raise exception 'forbidden: bad signature' using errcode = '42501';
    end if;
    delete from rating_submit_seen where at < now() - interval '10 minutes';
    insert into rating_submit_seen (sig_hash) values (extensions.digest(p_sig, 'sha256'))
        on conflict do nothing;
    if not found then
        raise exception 'forbidden: submission already used' using errcode = '42501';
    end if;

    -- b. Shape: a JSON object with known keys and the right types.
    begin
        r := p_rating::jsonb;
    exception when others then
        raise exception 'bad_request: rating is not JSON' using errcode = '22023';
    end;
    if jsonb_typeof(r) <> 'object' then
        raise exception 'bad_request: rating must be an object' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_object_keys(r) as fields(name) where fields.name <> all (allowed_keys)) then
        raise exception 'bad_request: unknown field' using errcode = '22023';
    end if;
    if jsonb_typeof(r -> 'spot_id') is distinct from 'string'
       or jsonb_typeof(r -> 'surfed_at') is distinct from 'string'
       or jsonb_typeof(r -> 'overall') is distinct from 'number'
       or jsonb_typeof(r -> 'device_id') is distinct from 'string'
       or jsonb_typeof(r -> 'forecast_shown') is distinct from 'object'
       or coalesce(jsonb_typeof(r -> 'wave_size'), 'null') not in ('string', 'null')
       or coalesce(jsonb_typeof(r -> 'surface'), 'null') not in ('string', 'null')
       or coalesce(jsonb_typeof(r -> 'crowd'), 'null') not in ('string', 'null')
       or coalesce(jsonb_typeof(r -> 'comment'), 'null') not in ('string', 'null')
       or coalesce(jsonb_typeof(r -> 'app_version'), 'null') not in ('string', 'null')
       or coalesce(jsonb_typeof(r -> 'near_beach'), 'null') not in ('boolean', 'null')
       or coalesce(jsonb_typeof(r -> 'weather_problem'), 'null') not in ('boolean', 'null') then
        raise exception 'bad_request: wrong field type' using errcode = '22023';
    end if;

    -- c. Values. Enums, 1-5, the 16 KB forecast copy and app_version length are also CHECK
    --    constraints on the table, so they hold for every writer.
    v_overall := (r ->> 'overall')::numeric;
    if (r ->> 'overall')::numeric <> v_overall or v_overall not between 1 and 5 then
        raise exception 'bad_request: overall must be a whole number 1-5' using errcode = '22023';
    end if;
    v_device := r ->> 'device_id';
    if v_device !~ '^[A-Za-z0-9_-]{16,64}$' then
        raise exception 'bad_request: bad device id' using errcode = '22023';
    end if;
    select * into v_spot from spots where id = r ->> 'spot_id' and active;
    if not found then
        raise exception 'bad_request: unknown spot' using errcode = '22023';
    end if;
    begin
        v_surfed := (r ->> 'surfed_at')::timestamptz;
    exception when others then
        raise exception 'bad_request: bad surfed_at' using errcode = '22023';
    end;
    -- today or yesterday at the beach, never in the future (1 h slack for fast phone clocks)
    if v_surfed < ((date_trunc('day', now() at time zone v_spot.timezone) - interval '1 day')
                   at time zone v_spot.timezone)
       or v_surfed > now() + interval '1 hour' then
        raise exception 'bad_request: surfed_at must be today or yesterday' using errcode = '22023';
    end if;
    -- Comment: no HTML tags, no control characters (newlines and tabs kept), max 280.
    v_comment := r ->> 'comment';
    if v_comment is not null then
        v_comment := regexp_replace(v_comment, '<[^>]*>', '', 'g');
        v_comment := regexp_replace(v_comment, '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g');
        v_comment := nullif(btrim(v_comment), '');
        if char_length(v_comment) > 280 then
            raise exception 'bad_request: comment longer than 280 characters' using errcode = '22023';
        end if;
    end if;

    -- d. Limits: max 3 per device per 24 h; max 6 per network per hour and 15 per 24 h.
    perform pg_advisory_xact_lock(hashtextextended('ratings:' || v_device, 0));
    select count(*) into recent from ratings
     where device_id = v_device and source = 'community' and created_at > now() - interval '24 hours';
    if recent >= device_per_day then
        raise exception 'rate_limit: max % ratings per device per day', device_per_day
            using errcode = 'P0001', hint = 'Try again tomorrow.';
    end if;
    select substring(extensions.digest(s.salt || '|' || p_ip, 'sha256') from 1 for 16)
      into v_hash from rating_ip_salt s;
    perform pg_advisory_xact_lock(hashtextextended('ratings-ip:' || encode(v_hash, 'hex'), 0));
    select count(*) filter (where created_at > now() - interval '1 hour'), count(*)
      into recent, day_count
      from rating_ip_log l
     where l.ip_hash = v_hash and created_at > now() - interval '24 hours';
    if recent >= ip_per_hour then
        raise exception 'rate_limit_ip: max % ratings per network per hour', ip_per_hour
            using errcode = 'P0001', hint = 'Try again later.';
    end if;
    if day_count >= ip_per_day then
        raise exception 'rate_limit_ip: max % ratings per network per day', ip_per_day
            using errcode = 'P0001', hint = 'Try again tomorrow.';
    end if;
    insert into rating_ip_log (ip_hash) values (v_hash);
    delete from rating_ip_log where created_at < now() - interval '48 hours';

    -- e. Store. The old trigger (migration 23) must not count this one again with the
    --    server's address: it skips rows inserted here.
    perform set_config('surf.via_submit', 'on', true);
    insert into ratings (spot_id, surfed_at, overall, wave_size, surface, crowd, comment, source,
                         device_id, near_beach, forecast_shown, app_version, weather_problem)
    values (v_spot.id, v_surfed, v_overall, r ->> 'wave_size', r ->> 'surface', r ->> 'crowd',
            v_comment, 'community', v_device, (r ->> 'near_beach')::boolean, r -> 'forecast_shown',
            r ->> 'app_version', (r ->> 'weather_problem')::boolean);
    perform set_config('surf.via_submit', '', true);
end;
$$;

revoke all on function public.submit_rating(text, text, bigint, text) from public;
grant execute on function public.submit_rating(text, text, bigint, text) to anon, authenticated;

-- The migration-23 trigger stays (for 0.8.x's direct inserts) until migration 26, but skips rows
-- that submit_rating already checked.
create or replace function public.ratings_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    ip_per_hour constant integer := 6;
    ip_per_day  constant integer := 15;
    recent    integer;
    day_count integer;
    ip        text;
    v_hash    bytea;
begin
    if new.source <> 'community' or current_setting('surf.via_submit', true) = 'on' then
        return new;
    end if;
    perform pg_advisory_xact_lock(hashtextextended('ratings:' || coalesce(new.device_id, ''), 0));
    select count(*) into recent from public.ratings
     where device_id = new.device_id and source = 'community' and created_at > now() - interval '24 hours';
    if recent >= 3 then
        raise exception 'rate_limit: max 3 ratings per device per day'
            using errcode = 'P0001', hint = 'Try again tomorrow.';
    end if;
    ip := nullif(trim(current_setting('request.headers', true)::json ->> 'cf-connecting-ip'), '');
    if ip is not null then
        select substring(sha256(convert_to(s.salt || '|' || ip, 'UTF8')) from 1 for 16)
          into v_hash from public.rating_ip_salt s;
        perform pg_advisory_xact_lock(hashtextextended('ratings-ip:' || encode(v_hash, 'hex'), 0));
        select count(*) filter (where created_at > now() - interval '1 hour'), count(*)
          into recent, day_count
          from public.rating_ip_log l
         where l.ip_hash = v_hash and created_at > now() - interval '24 hours';
        if recent >= ip_per_hour then
            raise exception 'rate_limit_ip: max % ratings per network per hour', ip_per_hour
                using errcode = 'P0001', hint = 'Try again later.';
        end if;
        if day_count >= ip_per_day then
            raise exception 'rate_limit_ip: max % ratings per network per day', ip_per_day
                using errcode = 'P0001', hint = 'Try again tomorrow.';
        end if;
        insert into public.rating_ip_log (ip_hash) values (v_hash);
        delete from public.rating_ip_log where created_at < now() - interval '48 hours';
    end if;
    return new;
end;
$$;
revoke all on function public.ratings_rate_limit() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Public summaries: aggregates only. Below 3 reports only the count is given. Field names
--    stay as before so app 0.8.x keeps working (avg_overall now holds the MEDIAN; comments are
--    always empty).
-- ---------------------------------------------------------------------------
create or replace function public.spot_reports_today(p_spot_id text)
returns json
language sql
stable
security definer
set search_path = public, pg_temp
as $$
    with s as (
        select id, timezone from spots where id = p_spot_id and active
    ),
    r as (
        select distinct on (coalesce(r.device_id, r.id::text), r.surfed_at)
               r.overall, r.wave_size, r.crowd, r.created_at
        from ratings r
        join s on s.id = r.spot_id
        where r.source in ('community', 'me')
          and not r.hidden
          and (r.surfed_at at time zone s.timezone)::date = (now() at time zone s.timezone)::date
    ),
    n as (select count(*)::integer as c from r)
    select json_build_object(
        'count',          (select c from n),
        'median_overall', case when (select c from n) >= 3 then
                              (select percentile_cont(0.5) within group (order by overall) from r) end,
        'avg_overall',    case when (select c from n) >= 3 then
                              (select percentile_cont(0.5) within group (order by overall) from r) end,
        'wave_size',      case when (select c from n) >= 3 then
                              (select wave_size from r where wave_size is not null
                               group by wave_size order by count(*) desc, max(created_at) desc limit 1) end,
        'crowd',          case when (select c from n) >= 3 then
                              (select crowd from r where crowd is not null
                               group by crowd order by count(*) desc, max(created_at) desc limit 1) end,
        'comments',       '[]'::json
    );
$$;

create or replace function public.spot_daily_ratings(p_spot_id text, p_days integer default 14)
returns table (day date, reports integer, avg_overall numeric)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
    select d.day, d.reports, d.median
    from (
        select (r.surfed_at at time zone s.timezone)::date                          as day,
               count(*)::integer                                                   as reports,
               round((percentile_cont(0.5) within group (order by r.overall))::numeric, 2) as median
        from ratings r
        join spots s on s.id = r.spot_id and s.active
        where r.spot_id = p_spot_id
          and r.source in ('community', 'me')
          and not r.hidden
          and r.surfed_at >= ((date_trunc('day', now() at time zone s.timezone)
                               - make_interval(days => least(greatest(p_days, 1), 60) - 1))
                              at time zone s.timezone)
        group by 1
    ) d
    where d.reports >= 3          -- days with fewer reports are not published at all
    order by d.day;
$$;

revoke all on function public.spot_reports_today(text) from public;
revoke all on function public.spot_daily_ratings(text, integer) from public;
grant execute on function public.spot_reports_today(text) to anon, authenticated, service_role;
grant execute on function public.spot_daily_ratings(text, integer) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Admin through Supabase Auth (replaces the shared password in Vercel).
--    After applying: create your user in Authentication > Users, then (SQL editor, your email):
--      insert into public.admins (user_id) select id from auth.users where email = '<your email>';
-- ---------------------------------------------------------------------------
create table if not exists public.admins (
    user_id  uuid primary key references auth.users (id) on delete cascade,
    added_at timestamptz not null default now()
);
alter table public.admins enable row level security;
revoke all on public.admins from public, anon, authenticated;
grant select on public.admins to service_role;

create table if not exists public.admin_log (
    id       bigint generated always as identity primary key,
    at       timestamptz not null default now(),
    admin_id uuid        not null,
    action   text        not null,
    target   text,
    detail   jsonb
);
alter table public.admin_log enable row level security;
revoke all on public.admin_log from public, anon, authenticated;
grant select on public.admin_log to service_role;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
    select auth.uid() is not null and exists (select 1 from public.admins where user_id = auth.uid())
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

-- 30 days of counts + the latest 50 ratings (device id cut to 6 characters).
create or replace function public.admin_summary()
returns json
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
    first_day date := (now() at time zone 'utc')::date - 29;
    result json;
begin
    if not public.is_admin() then
        raise exception 'not an admin' using errcode = '42501';
    end if;
    with days as (
        select generate_series((now() at time zone 'utc')::date, first_day, interval '-1 day')::date as day
    ),
    counts as (
        select day,
               sum(count) filter (where kind = 'visit')     as visits,
               sum(count) filter (where kind = 'visit_app') as app_visits,
               sum(count) filter (where kind = 'install')   as installs
        from daily_counts where day >= first_day group by day
    ),
    rated as (
        select (created_at at time zone 'utc')::date as day,
               count(*) filter (where not hidden) as ratings,
               count(*) filter (where hidden)     as hidden
        from ratings where created_at >= first_day group by 1
    )
    select json_build_object(
        'days', (select json_agg(json_build_object(
                    'day', d.day,
                    'visits', coalesce(c.visits, 0), 'appVisits', coalesce(c.app_visits, 0),
                    'installs', coalesce(c.installs, 0),
                    'ratings', coalesce(x.ratings, 0), 'hidden', coalesce(x.hidden, 0)) order by d.day desc)
                 from days d left join counts c using (day) left join rated x using (day)),
        'ratingsCapped', false,
        'latest', (select coalesce(json_agg(l order by l.created_at desc), '[]'::json) from (
                    select id, spot_id, surfed_at, created_at, overall, wave_size, surface, crowd,
                           comment, source, left(device_id, 6) as device, near_beach, app_version, hidden
                    from ratings order by created_at desc limit 50) l)
    ) into result;
    return result;
end;
$$;

create or replace function public.admin_set_hidden(p_id bigint, p_hidden boolean)
returns json
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
    result json;
begin
    if not public.is_admin() then
        raise exception 'not an admin' using errcode = '42501';
    end if;
    if p_id is null or p_hidden is null then
        raise exception 'id and hidden are required' using errcode = '22023';
    end if;
    update ratings set hidden = p_hidden, hidden_at = case when p_hidden then now() end
     where id = p_id
    returning json_build_object('id', id, 'hidden', hidden) into result;
    if result is null then
        raise exception 'no rating %', p_id using errcode = 'P0002';
    end if;
    insert into admin_log (admin_id, action, target, detail)
    values (auth.uid(), case when p_hidden then 'hide_rating' else 'show_rating' end, p_id::text, null);
    return result;
end;
$$;

create or replace function public.admin_usage()
returns json
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.is_admin() then
        raise exception 'not an admin' using errcode = '42501';
    end if;
    return public.usage_summary();
end;
$$;

revoke all on function public.admin_summary() from public, anon;
revoke all on function public.admin_set_hidden(bigint, boolean) from public, anon;
revoke all on function public.admin_usage() from public, anon;
grant execute on function public.admin_summary() to authenticated;
grant execute on function public.admin_set_hidden(bigint, boolean) to authenticated;
grant execute on function public.admin_usage() to authenticated;
