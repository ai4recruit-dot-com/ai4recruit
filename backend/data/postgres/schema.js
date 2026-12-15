// PostgreSQL storage for the app's key-value data.
//
// The app was written against Redis (Upstash): every record is a key holding a
// string (JSON documents), a hash, a set or a list. Rather than rewrite every
// route, the same commands run here as SQL functions, so the code above the
// store behaves exactly as before and only the database underneath changes.
//
//   kv_keys   one row per key: its kind, its value when it is a string, and
//             when it expires (rate limits, locks, verification codes)
//   kv_hash   hash fields         kv_set   set members         kv_list   list items
//
// Large values (assessments, resumes) are compressed by Postgres itself (TOAST,
// lz4), so they take a fraction of their size on disk and read back unchanged.
//
// exec(text[]) runs one command and exec_many(jsonb) a batch, each in a single
// round trip and a single transaction. Everything lives in its own schema,
// which Supabase's public REST API does not expose, with row-level security on
// as a second guard: only the server's own database login can read it.

export function schemaSql(schema) {
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error(`Invalid database schema name "${schema}"`);
  const S = schema;
  return `
create schema if not exists ${S};
revoke all on schema ${S} from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on schema ${S} from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on schema ${S} from authenticated'; end if;
end $$;

create table if not exists ${S}.kv_keys (
  key        text primary key,
  kind       text not null check (kind in ('string', 'hash', 'set', 'list')),
  val        text,
  expires_at timestamptz
);
create index if not exists kv_keys_expires_idx on ${S}.kv_keys (expires_at) where expires_at is not null;

create table if not exists ${S}.kv_hash (
  key   text not null references ${S}.kv_keys (key) on delete cascade,
  field text not null,
  val   text not null,
  primary key (key, field)
);
create table if not exists ${S}.kv_set (
  key    text not null references ${S}.kv_keys (key) on delete cascade,
  member text not null,
  primary key (key, member)
);
create table if not exists ${S}.kv_list (
  key text   not null references ${S}.kv_keys (key) on delete cascade,
  pos bigint not null,
  val text   not null,
  primary key (key, pos)
);

do $$ begin
  begin
    alter table ${S}.kv_keys alter column val set compression lz4;
    alter table ${S}.kv_hash alter column val set compression lz4;
    alter table ${S}.kv_list alter column val set compression lz4;
  exception when others then
    null; -- a server built without lz4 keeps its default (pglz) compression
  end;
end $$;

alter table ${S}.kv_keys enable row level security;
alter table ${S}.kv_hash enable row level security;
alter table ${S}.kv_set  enable row level security;
alter table ${S}.kv_list enable row level security;

-- The key's kind, or null when it does not exist. An expired key is removed
-- first, so it reads as missing exactly as it would in Redis.
create or replace function ${S}._kind(k text) returns text
language plpgsql set search_path = ${S}, pg_temp as $fn$
declare knd text;
begin
  delete from kv_keys where key = k and expires_at is not null and expires_at <= clock_timestamp();
  select kind into knd from kv_keys where key = k;
  return knd;
end $fn$;

-- Makes sure key k exists with the given kind, and locks it for this transaction.
create or replace function ${S}._ensure(k text, want text) returns void
language plpgsql set search_path = ${S}, pg_temp as $fn$
declare knd text;
begin
  perform _kind(k);
  insert into kv_keys (key, kind) values (k, want) on conflict (key) do nothing;
  select kind into knd from kv_keys where key = k for update;
  if knd <> want then
    raise exception 'WRONGTYPE Operation against a key holding the wrong kind of value';
  end if;
end $fn$;

-- The key's kind when it exists, raising WRONGTYPE when it holds another kind.
create or replace function ${S}._typed(k text, want text) returns boolean
language plpgsql set search_path = ${S}, pg_temp as $fn$
declare knd text := _kind(k);
begin
  if knd is null then return false; end if;
  if knd <> want then
    raise exception 'WRONGTYPE Operation against a key holding the wrong kind of value';
  end if;
  return true;
end $fn$;

-- Redis removes a hash, set or list once its last element is gone.
create or replace function ${S}._drop_if_empty(k text, knd text) returns void
language plpgsql set search_path = ${S}, pg_temp as $fn$
begin
  if knd = 'hash' and not exists (select 1 from kv_hash where key = k) then delete from kv_keys where key = k;
  elsif knd = 'set' and not exists (select 1 from kv_set where key = k) then delete from kv_keys where key = k;
  elsif knd = 'list' and not exists (select 1 from kv_list where key = k) then delete from kv_keys where key = k;
  end if;
end $fn$;

create or replace function ${S}._int(v text) returns bigint
language plpgsql immutable as $fn$
begin
  return v::bigint;
exception when others then
  raise exception 'ERR value is not an integer or out of range';
end $fn$;

-- Runs one Redis command. a[1] is the command, a[2..] its arguments, all text.
create or replace function ${S}.exec(a text[]) returns jsonb
language plpgsql set search_path = ${S}, pg_temp as $fn$
declare
  c    text := upper(a[1]);
  k    text := a[2];
  n    int  := coalesce(array_length(a, 1), 0);
  i    int;
  opt  text;
  knd  text;
  cnt  bigint;
  step bigint;
  ms   bigint;
  lo   bigint;
  hi   bigint;
  len  bigint;
  st   bigint;
  sp   bigint;
  v    text;
  prev text;
  ex   timestamptz;
  nx   boolean := false;
  xx   boolean := false;
  want_get boolean := false;
  keep_ttl boolean := false;
  res  jsonb;
begin
  case c
  when 'PING' then
    return to_jsonb('PONG'::text);

  when 'GET' then
    if not _typed(k, 'string') then return 'null'::jsonb; end if;
    select val into v from kv_keys where key = k;
    return to_jsonb(v);

  when 'STRLEN' then
    if not _typed(k, 'string') then return to_jsonb(0); end if;
    select octet_length(val) into cnt from kv_keys where key = k;
    return to_jsonb(cnt);

  when 'SET' then
    if n < 3 then raise exception 'ERR wrong number of arguments for ''set'' command'; end if;
    i := 4;
    while i <= n loop
      opt := upper(a[i]);
      if opt = 'NX' then nx := true;
      elsif opt = 'XX' then xx := true;
      elsif opt = 'GET' then want_get := true;
      elsif opt = 'KEEPTTL' then keep_ttl := true;
      elsif opt = 'EX' then ms := _int(a[i + 1]) * 1000; i := i + 1;
      elsif opt = 'PX' then ms := _int(a[i + 1]); i := i + 1;
      elsif opt = 'EXAT' then ms := _int(a[i + 1]) * 1000 - (extract(epoch from clock_timestamp()) * 1000)::bigint; i := i + 1;
      elsif opt = 'PXAT' then ms := _int(a[i + 1]) - (extract(epoch from clock_timestamp()) * 1000)::bigint; i := i + 1;
      else raise exception 'ERR syntax error';
      end if;
      i := i + 1;
    end loop;
    ex := case when ms is not null then clock_timestamp() + ms * interval '1 millisecond' end;
    knd := _kind(k);
    if want_get and knd is not null and knd <> 'string' then
      raise exception 'WRONGTYPE Operation against a key holding the wrong kind of value';
    end if;
    if knd = 'string' then select val into prev from kv_keys where key = k; end if;
    if nx then
      insert into kv_keys (key, kind, val, expires_at) values (k, 'string', a[3], ex)
      on conflict (key) do nothing;
      if not found then return case when want_get then to_jsonb(prev) else 'null'::jsonb end; end if;
      return case when want_get then 'null'::jsonb else to_jsonb('OK'::text) end;
    end if;
    if xx and knd is null then return 'null'::jsonb; end if;
    if knd is not null and knd <> 'string' then delete from kv_keys where key = k; end if;
    insert into kv_keys (key, kind, val, expires_at) values (k, 'string', a[3], ex)
    on conflict (key) do update
      set kind = 'string', val = excluded.val,
          expires_at = case when keep_ttl then kv_keys.expires_at else excluded.expires_at end;
    return case when want_get then to_jsonb(prev) else to_jsonb('OK'::text) end;

  when 'DEL', 'UNLINK' then
    with d as (delete from kv_keys where key = any (a[2:n]) returning expires_at)
    select count(*) filter (where expires_at is null or expires_at > clock_timestamp()) into cnt from d;
    return to_jsonb(cnt);

  -- Not a Redis command: deletes a string key only while it still holds the
  -- given value. Releases a lock in one round trip instead of GET then DEL.
  when 'DELIFEQ' then
    delete from kv_keys
    where key = k and kind = 'string' and val = a[3]
      and (expires_at is null or expires_at > clock_timestamp());
    return to_jsonb(case when found then 1 else 0 end);

  -- Not a Redis command: sets a hash field only while it still holds the
  -- expected value (compare-and-set), so a bulk edit never overwrites a
  -- change somebody else made after it read. Returns 1 when written.
  when 'HCAS' then
    if not _typed(k, 'hash') then return to_jsonb(0); end if;
    update kv_hash set val = a[5] where key = k and field = a[3] and val = a[4];
    return to_jsonb(case when found then 1 else 0 end);

  when 'EXISTS' then
    select count(*) into cnt
    from unnest(a[2:n]) u(x) join kv_keys kk on kk.key = u.x
    where kk.expires_at is null or kk.expires_at > clock_timestamp();
    return to_jsonb(cnt);

  when 'MGET' then
    select coalesce(jsonb_agg(case when kk.kind = 'string'
                                   and (kk.expires_at is null or kk.expires_at > clock_timestamp())
                              then to_jsonb(kk.val) else 'null'::jsonb end order by u.ord), '[]'::jsonb)
      into res
    from unnest(a[2:n]) with ordinality u(x, ord) left join kv_keys kk on kk.key = u.x;
    return res;

  when 'INCR', 'INCRBY', 'DECR', 'DECRBY' then
    step := case c when 'INCR' then 1 when 'DECR' then -1 when 'INCRBY' then _int(a[3]) else -_int(a[3]) end;
    knd := _kind(k);
    if knd is not null and knd <> 'string' then
      raise exception 'WRONGTYPE Operation against a key holding the wrong kind of value';
    end if;
    insert into kv_keys (key, kind, val) values (k, 'string', step::text)
    on conflict (key) do update set val = (_int(kv_keys.val) + step)::text
    returning _int(val) into cnt;
    return to_jsonb(cnt);

  when 'EXPIRE', 'PEXPIRE' then
    ms := case when c = 'EXPIRE' then _int(a[3]) * 1000 else _int(a[3]) end;
    if _kind(k) is null then return to_jsonb(0); end if;
    if ms <= 0 then
      delete from kv_keys where key = k;
    else
      update kv_keys set expires_at = clock_timestamp() + ms * interval '1 millisecond' where key = k;
    end if;
    return to_jsonb(1);

  when 'PERSIST' then
    if _kind(k) is null then return to_jsonb(0); end if;
    update kv_keys set expires_at = null where key = k and expires_at is not null;
    return to_jsonb(case when found then 1 else 0 end);

  when 'TTL', 'PTTL' then
    if _kind(k) is null then return to_jsonb(-2); end if;
    select expires_at into ex from kv_keys where key = k;
    if ex is null then return to_jsonb(-1); end if;
    ms := greatest(0, ceil(extract(epoch from (ex - clock_timestamp())) * 1000))::bigint;
    return to_jsonb(case when c = 'TTL' then (ms + 500) / 1000 else ms end);

  when 'TYPE' then
    return to_jsonb(coalesce(_kind(k), 'none'));

  when 'DBSIZE' then
    select count(*) into cnt from kv_keys where expires_at is null or expires_at > clock_timestamp();
    return to_jsonb(cnt);

  when 'SCAN' then
    -- One pass returns every matching key, with cursor 0 meaning "done".
    v := null;
    i := 3;
    while i <= n loop
      opt := upper(a[i]);
      if opt = 'MATCH' then v := a[i + 1]; i := i + 2;
      elsif opt in ('COUNT', 'TYPE') then
        if opt = 'TYPE' then prev := lower(a[i + 1]); end if;
        i := i + 2;
      else raise exception 'ERR syntax error';
      end if;
    end loop;
    select jsonb_build_array('0', coalesce(jsonb_agg(key order by key), '[]'::jsonb)) into res
    from kv_keys
    where (expires_at is null or expires_at > clock_timestamp())
      and (v is null or key like replace(replace(replace(replace(replace(v, '\\', '\\\\'), '%', '\\%'), '_', '\\_'), '*', '%'), '?', '_'))
      and (prev is null or kind = prev);
    return res;

  -- Sets
  when 'SADD' then
    perform _ensure(k, 'set');
    with ins as (
      insert into kv_set (key, member) select distinct k, m from unnest(a[3:n]) m
      on conflict do nothing returning 1)
    select count(*) into cnt from ins;
    return to_jsonb(cnt);

  when 'SREM' then
    if not _typed(k, 'set') then return to_jsonb(0); end if;
    with d as (delete from kv_set where key = k and member = any (a[3:n]) returning 1)
    select count(*) into cnt from d;
    perform _drop_if_empty(k, 'set');
    return to_jsonb(cnt);

  when 'SMEMBERS' then
    if not _typed(k, 'set') then return '[]'::jsonb; end if;
    select coalesce(jsonb_agg(member order by member), '[]'::jsonb) into res from kv_set where key = k;
    return res;

  when 'SISMEMBER' then
    if not _typed(k, 'set') then return to_jsonb(0); end if;
    return to_jsonb(case when exists (select 1 from kv_set where key = k and member = a[3]) then 1 else 0 end);

  when 'SCARD' then
    if not _typed(k, 'set') then return to_jsonb(0); end if;
    select count(*) into cnt from kv_set where key = k;
    return to_jsonb(cnt);

  -- Lists (the job queue)
  when 'LPUSH', 'RPUSH' then
    perform _ensure(k, 'list');
    select min(pos), max(pos) into lo, hi from kv_list where key = k;
    if lo is null then lo := 1; hi := 0; end if;
    for i in 3..n loop
      if c = 'LPUSH' then lo := lo - 1; insert into kv_list (key, pos, val) values (k, lo, a[i]);
      else hi := hi + 1; insert into kv_list (key, pos, val) values (k, hi, a[i]);
      end if;
    end loop;
    select count(*) into cnt from kv_list where key = k;
    return to_jsonb(cnt);

  when 'RPOP', 'LPOP' then
    if not _typed(k, 'list') then return 'null'::jsonb; end if;
    perform 1 from kv_keys where key = k for update;
    if c = 'RPOP' then
      delete from kv_list where key = k and pos = (select max(pos) from kv_list where key = k) returning val into v;
    else
      delete from kv_list where key = k and pos = (select min(pos) from kv_list where key = k) returning val into v;
    end if;
    perform _drop_if_empty(k, 'list');
    return to_jsonb(v);

  when 'LLEN' then
    if not _typed(k, 'list') then return to_jsonb(0); end if;
    select count(*) into cnt from kv_list where key = k;
    return to_jsonb(cnt);

  when 'LRANGE' then
    if not _typed(k, 'list') then return '[]'::jsonb; end if;
    select count(*) into len from kv_list where key = k;
    st := _int(a[3]); sp := _int(a[4]);
    if st < 0 then st := greatest(len + st, 0); end if;
    if sp < 0 then sp := len + sp; end if;
    if sp >= len then sp := len - 1; end if;
    if st > sp then return '[]'::jsonb; end if;
    select coalesce(jsonb_agg(val order by pos), '[]'::jsonb) into res
    from (select pos, val from kv_list where key = k order by pos offset st limit (sp - st + 1)) s;
    return res;

  -- Hashes
  when 'HSET' then
    if n < 4 or (n - 2) % 2 <> 0 then raise exception 'ERR wrong number of arguments for ''hset'' command'; end if;
    perform _ensure(k, 'hash');
    with src as (
      select distinct on (f) f, v2 from (
        select a[g] as f, a[g + 1] as v2, g from generate_series(3, n, 2) g
      ) s order by f, g desc),
    ins as (
      insert into kv_hash (key, field, val) select k, f, v2 from src
      on conflict (key, field) do update set val = excluded.val
      returning (xmax = 0) as added)
    select count(*) filter (where added) into cnt from ins;
    return to_jsonb(cnt);

  when 'HSETNX' then
    perform _ensure(k, 'hash');
    insert into kv_hash (key, field, val) values (k, a[3], a[4]) on conflict do nothing;
    return to_jsonb(case when found then 1 else 0 end);

  when 'HGET' then
    if not _typed(k, 'hash') then return 'null'::jsonb; end if;
    select val into v from kv_hash where key = k and field = a[3];
    return to_jsonb(v);

  when 'HMGET' then
    if not _typed(k, 'hash') then
      select coalesce(jsonb_agg('null'::jsonb), '[]'::jsonb) into res from unnest(a[3:n]);
      return res;
    end if;
    select coalesce(jsonb_agg(to_jsonb(h.val) order by u.ord), '[]'::jsonb) into res
    from unnest(a[3:n]) with ordinality u(f, ord) left join kv_hash h on h.key = k and h.field = u.f;
    return res;

  when 'HGETALL' then
    if not _typed(k, 'hash') then return '[]'::jsonb; end if;
    select coalesce(jsonb_agg(e order by field, o), '[]'::jsonb) into res
    from kv_hash h, lateral (values (1, to_jsonb(h.field)), (2, to_jsonb(h.val))) p(o, e)
    where h.key = k;
    return res;

  when 'HDEL' then
    if not _typed(k, 'hash') then return to_jsonb(0); end if;
    with d as (delete from kv_hash where key = k and field = any (a[3:n]) returning 1)
    select count(*) into cnt from d;
    perform _drop_if_empty(k, 'hash');
    return to_jsonb(cnt);

  when 'HLEN' then
    if not _typed(k, 'hash') then return to_jsonb(0); end if;
    select count(*) into cnt from kv_hash where key = k;
    return to_jsonb(cnt);

  when 'HEXISTS' then
    if not _typed(k, 'hash') then return to_jsonb(0); end if;
    return to_jsonb(case when exists (select 1 from kv_hash where key = k and field = a[3]) then 1 else 0 end);

  when 'HKEYS' then
    if not _typed(k, 'hash') then return '[]'::jsonb; end if;
    select coalesce(jsonb_agg(field order by field), '[]'::jsonb) into res from kv_hash where key = k;
    return res;

  when 'HINCRBY' then
    step := _int(a[4]);
    perform _ensure(k, 'hash');
    insert into kv_hash (key, field, val) values (k, a[3], step::text)
    on conflict (key, field) do update set val = (_int(kv_hash.val) + step)::text
    returning _int(val) into cnt;
    return to_jsonb(cnt);

  else
    raise exception 'ERR unknown command ''%''', lower(c);
  end case;
end $fn$;

-- Runs a batch (Upstash's /pipeline and /multi-exec) in one round trip. A
-- failing command reports its own error and the rest still run, as in Redis.
create or replace function ${S}.exec_many(cmds jsonb) returns jsonb
language plpgsql set search_path = ${S}, pg_temp as $fn$
declare
  results jsonb := '[]'::jsonb;
  cmd jsonb;
  r jsonb;
begin
  for cmd in select value from jsonb_array_elements(cmds) loop
    begin
      r := exec(array(select jsonb_array_elements_text(cmd)));
      results := results || jsonb_build_array(jsonb_build_object('result', r));
    exception when others then
      results := results || jsonb_build_array(jsonb_build_object('error', sqlerrm));
    end;
  end loop;
  return results;
end $fn$;

-- Removes keys whose time is up. Reads already treat them as gone; this only
-- frees the space. Called now and then by the server.
create or replace function ${S}.purge_expired() returns bigint
language sql set search_path = ${S}, pg_temp as $fn$
  with d as (delete from kv_keys where expires_at is not null and expires_at <= clock_timestamp() returning 1)
  select count(*) from d;
$fn$;

revoke all on all tables in schema ${S} from public;
revoke all on all functions in schema ${S} from public;
`;
}
