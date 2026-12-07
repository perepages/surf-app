-- Enrich admin_summary() with the already-stored rating context so /admin can expand any
-- rating to inspect what the surfer saw and what stations/buoys/cams recorded around that time.
-- Still admin-only (is_admin()) and privacy-preserving: no raw IPs, no GPS, no full device_id.
-- Safe to run again.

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
    ),
    device_counts as (
        select device_id,
               count(*)::integer                  as total,
               count(*) filter (where hidden)::integer as hidden_count
        from ratings
        where device_id is not null
        group by device_id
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
                    select r.id,
                           r.spot_id,
                           coalesce(s.name, r.spot_id) as spot_name,
                           r.surfed_at,
                           r.created_at,
                           r.overall,
                           r.wave_size,
                           r.surface,
                           r.crowd,
                           r.comment,
                           r.source,
                           left(r.device_id, 6) as device,
                           dc.total             as device_ratings,
                           dc.hidden_count      as device_hidden,
                           r.near_beach,
                           r.weather_problem,
                           r.app_version,
                           r.hidden,
                           r.hidden_at,
                           case
                               when r.forecast_shown is null then null
                               when jsonb_typeof(r.forecast_shown -> 'hours') = 'array' then
                                   (r.forecast_shown - 'hours')
                                   || jsonb_build_object('hours_count', jsonb_array_length(r.forecast_shown -> 'hours'))
                               else r.forecast_shown
                           end as forecast_shown,
                           r.weather_measured,
                           to_jsonb(b) as buoy,
                           to_jsonb(c) as cam
                    from ratings r
                    left join spots s on s.id = r.spot_id
                    left join device_counts dc on dc.device_id = r.device_id
                    left join lateral (
                        select o.buoy_id, o.observed_at, o.wave_height, o.wave_period,
                               o.wave_direction, o.wind_speed, o.wind_direction
                        from observations o
                        where o.spot_id = r.spot_id
                          and o.observed_at between r.surfed_at - interval '90 minutes'
                                                and r.surfed_at + interval '90 minutes'
                        order by abs(extract(epoch from (o.observed_at - r.surfed_at)))
                        limit 1
                    ) b on true
                    left join lateral (
                        select sn.taken_at, sn.crowd_water, sn.crowd_beach, sn.quality
                        from snapshots sn
                        where sn.spot_id = r.spot_id
                          and sn.taken_at between r.surfed_at - interval '90 minutes'
                                              and r.surfed_at + interval '90 minutes'
                        order by abs(extract(epoch from (sn.taken_at - r.surfed_at)))
                        limit 1
                    ) c on true
                    order by r.created_at desc
                    limit 50) l)
    ) into result;
    return result;
end;
$$;

revoke all on function public.admin_summary() from public, anon;
grant execute on function public.admin_summary() to authenticated;
