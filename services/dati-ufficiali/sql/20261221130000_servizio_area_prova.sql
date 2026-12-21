-- Servizio dati ufficiali — identità dedicata dell'Area di Prova (Tony 21/12/2026, «Sicurezza database»).
--
-- Crea il ruolo svc_dati_area_prova (NOLOGIN: nessuna credenziale viene creata qui) e lo schema servizio_area_prova con
-- quattro funzioni. Il ruolo può eseguire SOLO queste funzioni: nessun privilegio su tabelle, nessun accesso alle funzioni
-- di servizio_dati, nessun altro schema. Le funzioni accettano soltanto:
--   - regulatory-values, regulatory-approval-domains, audit-events di tenant_area-prova;
--   - official-service-runs, official-service-locks, official-service-documents di tenant_piattaforma (record propri);
-- e in scrittura, in più:
--   - regulatory-values: solo record NUOVI (un valore esistente non si riscrive mai);
--   - regulatory-approval-domains: ogni approvazione già presente deve restare identica (si possono solo aggiungere);
--   - audit-events: solo eventi dell'identità user_svc-dati-ufficiali-area-prova.
-- Ogni altra collezione o tenant (Piattaforma, Energia Priva, qualsiasi altra azienda) è rifiutata dal database.
-- Le funzioni delegano a servizio_dati.leggi/elenca/scrivi: restano in vigore tutte le regole esistenti (permessi, aziende
-- registrate, sola aggiunta, versioni, audit del servizio) e il registro servizio_dati.registro annota session_user, cioè
-- svc_dati_area_prova. Ruolo svc_dati_ufficiali, permessi, policy, approvazioni e audit esistenti: NON modificati.
--
-- Da applicare solo dopo approvazione esplicita (SQL Editor, utente postgres). Annullamento: 20261221130000_servizio_area_prova.down.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if not exists (select 1 from pg_namespace where nspname = 'servizio_dati') then raise exception 'SERVIZIO_DATI_ASSENTE'; end if;
  if exists (select 1 from pg_namespace where nspname = 'servizio_area_prova') then raise exception 'SERVIZIO_AREA_PROVA_GIA_APPLICATA'; end if;
  if not exists (select 1 from pg_roles where rolname = 'svc_dati_area_prova') then
    create role svc_dati_area_prova nologin noinherit nobypassrls nocreatedb nocreaterole connection limit 2;
  end if;
end $$;

alter role svc_dati_area_prova set statement_timeout = '30s';
alter role svc_dati_area_prova set idle_in_transaction_session_timeout = '30s';
alter role svc_dati_area_prova set search_path = servizio_area_prova;
revoke all on schema public from svc_dati_area_prova;

create schema servizio_area_prova;
revoke all on schema servizio_area_prova from public;
alter default privileges in schema servizio_area_prova revoke all on functions from public;

-- Destinazioni ammesse: l'unico posto in cui sono scritte.
create or replace function servizio_area_prova._ammesso(p_collection text, p_tenant_id text) returns void
language plpgsql stable security definer set search_path = pg_catalog, pg_temp
as $$
begin
  if p_tenant_id = 'tenant_area-prova' and p_collection in ('regulatory-values', 'regulatory-approval-domains', 'audit-events') then return; end if;
  if p_tenant_id = 'tenant_piattaforma' and p_collection in ('official-service-runs', 'official-service-locks', 'official-service-documents') then return; end if;
  raise exception 'SERVIZIO_AREA_PROVA_DESTINAZIONE_NEGATA';
end;
$$;

-- L'Area di Prova, se è un'azienda registrata: nessun'altra azienda è visibile.
create or replace function servizio_area_prova.aziende() returns setof text
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$ select t from servizio_dati.aziende_clienti() t where t = 'tenant_area-prova'; $$;

create or replace function servizio_area_prova.leggi(p_collection text, p_tenant_id text, p_record_id text) returns setof public.runtime_records
language plpgsql stable security definer set search_path = pg_catalog, pg_temp
as $$
begin
  perform servizio_area_prova._ammesso(p_collection, p_tenant_id);
  return query select * from servizio_dati.leggi(p_collection, p_tenant_id, p_record_id);
end;
$$;

create or replace function servizio_area_prova.elenca(p_collection text, p_tenant_id text) returns setof public.runtime_records
language plpgsql stable security definer set search_path = pg_catalog, pg_temp
as $$
begin
  perform servizio_area_prova._ammesso(p_collection, p_tenant_id);
  return query select * from servizio_dati.elenca(p_collection, p_tenant_id);
end;
$$;

create or replace function servizio_area_prova.scrivi(
  p_collection text, p_tenant_id text, p_record_id text, p_payload jsonb,
  p_expected_version integer default null, p_idempotency_key text default null, p_now timestamptz default null, p_append_only boolean default false
) returns setof public.runtime_records
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare corrente public.runtime_records;
begin
  perform servizio_area_prova._ammesso(p_collection, p_tenant_id);
  select * into corrente from public.runtime_records where collection = p_collection and tenant_id = p_tenant_id and record_id = p_record_id;
  if p_collection = 'regulatory-values' and corrente.record_id is not null
     and not (p_idempotency_key is not null and corrente.idempotency_key = p_idempotency_key and corrente.payload = p_payload) then
    raise exception 'SERVIZIO_AREA_PROVA_DATO_APPROVATO_IMMUTABILE';
  end if;
  if p_collection = 'regulatory-approval-domains' and corrente.record_id is not null and exists (
       select 1 from jsonb_array_elements(coalesce(corrente.payload->'effectiveApprovals', '[]'::jsonb)) prima
        where not exists (select 1 from jsonb_array_elements(coalesce(p_payload->'effectiveApprovals', '[]'::jsonb)) dopo where dopo = prima)) then
    raise exception 'SERVIZIO_AREA_PROVA_DATO_APPROVATO_IMMUTABILE';
  end if;
  if p_collection = 'audit-events' and p_payload->>'principalId' is distinct from 'user_svc-dati-ufficiali-area-prova' then
    raise exception 'SERVIZIO_AREA_PROVA_AUDIT_NON_DEL_SERVIZIO';
  end if;
  -- I valori regolati si inseriscono soltanto (sola aggiunta forzata).
  return query select * from servizio_dati.scrivi(p_collection, p_tenant_id, p_record_id, p_payload, p_expected_version, p_idempotency_key, p_now,
    p_append_only or p_collection = 'regulatory-values');
end;
$$;

revoke all on all functions in schema servizio_area_prova from public;
do $$
declare r record;
begin
  for r in select rolname from pg_roles where rolname in ('anon', 'authenticated', 'service_role', 'svc_dati_ufficiali') loop
    execute format('revoke all on all functions in schema servizio_area_prova from %I', r.rolname);
    execute format('revoke all on schema servizio_area_prova from %I', r.rolname);
  end loop;
end $$;
grant usage on schema servizio_area_prova to svc_dati_area_prova;
grant execute on function servizio_area_prova.aziende() to svc_dati_area_prova;
grant execute on function servizio_area_prova.leggi(text, text, text) to svc_dati_area_prova;
grant execute on function servizio_area_prova.elenca(text, text) to svc_dati_area_prova;
grant execute on function servizio_area_prova.scrivi(text, text, text, jsonb, integer, text, timestamptz, boolean) to svc_dati_area_prova;

-- Proprietario: lo stesso delle funzioni di servizio_dati (RLS e privilegi già esistenti), CREATE concesso solo per il passaggio.
grant usage on schema servizio_area_prova to servizio_dati_proprietario;
grant create on schema servizio_area_prova to servizio_dati_proprietario;
alter function servizio_area_prova._ammesso(text, text) owner to servizio_dati_proprietario;
alter function servizio_area_prova.aziende() owner to servizio_dati_proprietario;
alter function servizio_area_prova.leggi(text, text, text) owner to servizio_dati_proprietario;
alter function servizio_area_prova.elenca(text, text) owner to servizio_dati_proprietario;
alter function servizio_area_prova.scrivi(text, text, text, jsonb, integer, text, timestamptz, boolean) owner to servizio_dati_proprietario;
revoke create on schema servizio_area_prova from servizio_dati_proprietario;

-- Verifica finale: un solo controllo fallito annulla tutto.
do $$
declare f record; problema text := null;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'servizio_area_prova' loop
    if pg_get_userbyid((select proowner from pg_proc where oid = f.oid)) <> 'servizio_dati_proprietario' then problema := 'proprietario ' || f.proname; end if;
    if (select proacl from pg_proc where oid = f.oid) is null or exists (select 1 from aclexplode((select proacl from pg_proc where oid = f.oid)) a where a.grantee = 0) then problema := 'PUBLIC su ' || f.proname; end if;
    if not (select prosecdef from pg_proc where oid = f.oid) then problema := 'non SECURITY DEFINER ' || f.proname; end if;
  end loop;
  if has_function_privilege('svc_dati_area_prova', 'servizio_dati.scrivi(text, text, text, jsonb, integer, text, timestamptz, boolean)', 'EXECUTE')
     or has_function_privilege('svc_dati_area_prova', 'servizio_dati.leggi(text, text, text)', 'EXECUTE')
     or has_function_privilege('svc_dati_area_prova', 'servizio_dati.elenca(text, text)', 'EXECUTE')
     or has_function_privilege('svc_dati_area_prova', 'servizio_dati.aziende_clienti()', 'EXECUTE')
     or has_function_privilege('svc_dati_area_prova', 'servizio_area_prova._ammesso(text, text)', 'EXECUTE')
     or has_schema_privilege('svc_dati_area_prova', 'servizio_dati', 'USAGE')
     or has_table_privilege('svc_dati_area_prova', 'public.runtime_records', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     or has_schema_privilege('svc_dati_area_prova', 'servizio_area_prova', 'CREATE')
     or has_schema_privilege('svc_dati_area_prova', 'public', 'CREATE')
     or has_function_privilege('svc_dati_ufficiali', 'servizio_area_prova.scrivi(text, text, text, jsonb, integer, text, timestamptz, boolean)', 'EXECUTE')
     or exists (select 1 from pg_roles where rolname = 'svc_dati_area_prova' and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication or rolcanlogin))
     or exists (select 1 from pg_auth_members a join pg_roles r on r.oid = a.member where r.rolname = 'svc_dati_area_prova') then
    problema := 'privilegi di svc_dati_area_prova più ampi del previsto';
  end if;
  if exists (select 1 from pg_roles where rolname in ('anon', 'authenticated', 'service_role', 'authenticator') and has_schema_privilege(oid, 'servizio_area_prova', 'USAGE')) then
    problema := 'ruoli API con accesso allo schema servizio_area_prova';
  end if;
  if problema is not null then raise exception 'SERVIZIO_AREA_PROVA_MIGRAZIONE_NON_SICURA: %', problema; end if;
end $$;

commit;

-- Attivazione della credenziale (separata, NON autorizzata il 21/12/2026, mai nel repository):
--   alter role svc_dati_area_prova login password '<password generata, conservata solo nelle variabili Vercel del servizio>';
-- Revoca immediata in qualsiasi momento:
--   alter role svc_dati_area_prova nologin;
