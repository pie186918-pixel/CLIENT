-- =====================================================================
-- Aggiornamento 11: pazienti urgenti, registro attività,
-- clienti inattivi e statistiche (le ultime tre solo per il responsabile).
-- Incolla in Supabase > SQL Editor e premi "Run". Si può rieseguire senza problemi.
-- Va ridistribuita anche la funzione gestione-clienti-.
-- =====================================================================

-- ---------- Pazienti urgenti ----------
alter table public.animali add column if not exists urgente boolean not null default false;

-- ---------- Registro attività ----------
create table if not exists public.registro (
  id       bigint generated always as identity primary key,
  quando   timestamptz not null default now(),
  chi      uuid,
  chi_nome text,
  azione   text not null,
  dettaglio text
);
create index if not exists registro_quando_idx on public.registro(quando desc);

alter table public.registro enable row level security;
revoke all on public.registro from anon, authenticated;
grant select on public.registro to authenticated;
drop policy if exists "registro: responsabile" on public.registro;
create policy "registro: responsabile" on public.registro
  for select to authenticated using (public.is_responsabile());

-- Scrive una riga a nome di chi è entrato. Le azioni della funzione gestione-clienti-
-- (chiave di servizio, nessun utente) le registra la funzione stessa.
create or replace function public.scrivi_registro(azione text, dettaglio text)
returns void language plpgsql security definer set search_path = public as $$
declare nome text;
begin
  if auth.uid() is null then return; end if;
  select coalesce(
    (select nullif(s.nome, '') from public.staff s where s.user_id = auth.uid()),
    (select 'Cliente ' || c.nome from public.clienti c where c.user_id = auth.uid()),
    'Sconosciuto') into nome;
  insert into public.registro (chi, chi_nome, azione, dettaglio) values (auth.uid(), nome, azione, dettaglio);
  -- Si tiene un anno di registro
  if random() < 0.02 then
    delete from public.registro where quando < now() - interval '1 year';
  end if;
end;
$$;
revoke execute on function public.scrivi_registro(text, text) from public, anon, authenticated;

create or replace function public.nome_paziente(a uuid)
returns text language sql stable security definer set search_path = public as $$
  select a2.nome || ' (' || c.nome || ')' from public.animali a2 join public.clienti c on c.id = a2.cliente_id where a2.id = a;
$$;
revoke execute on function public.nome_paziente(uuid) from public, anon, authenticated;

-- Pazienti: aggiunti, eliminati, veterinario cambiato, urgente
create or replace function public.registro_animali()
returns trigger language plpgsql security definer set search_path = public as $$
declare cl text; v1 text; v2 text;
begin
  if tg_op = 'INSERT' then
    select nome into cl from public.clienti where id = new.cliente_id;
    perform public.scrivi_registro('Paziente aggiunto', new.nome || ' (' || coalesce(cl, '?') || ')');
  elsif tg_op = 'DELETE' then
    select nome into cl from public.clienti where id = old.cliente_id;
    -- Se è sparito anche il cliente, è un'eliminazione a cascata: si registra solo il cliente
    if cl is null then return null; end if;
    perform public.scrivi_registro('Paziente eliminato', old.nome || ' (' || coalesce(cl, '?') || ')');
  else
    if new.veterinario_id is distinct from old.veterinario_id then
      select nome into v1 from public.staff where user_id = old.veterinario_id;
      select nome into v2 from public.staff where user_id = new.veterinario_id;
      perform public.scrivi_registro('Veterinario cambiato',
        public.nome_paziente(new.id) || ': ' || coalesce(v1, 'nessuno') || ' → ' || coalesce(v2, 'nessuno'));
    end if;
    if new.urgente is distinct from old.urgente then
      perform public.scrivi_registro(case when new.urgente then 'Segnato urgente' else 'Tolto urgente' end,
        public.nome_paziente(new.id));
    end if;
  end if;
  return null;
end;
$$;
drop trigger if exists animali_registro on public.animali;
create trigger animali_registro after insert or update or delete on public.animali
  for each row execute function public.registro_animali();

-- Foto eliminate
create or replace function public.registro_foto()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Se è sparito il paziente, è un'eliminazione a cascata: non si registra foto per foto
  if not exists (select 1 from public.animali where id = old.animale_id) then return null; end if;
  perform public.scrivi_registro('Foto eliminata',
    coalesce(public.nome_paziente(old.animale_id), '?') || ', foto del ' || to_char(old.data_foto, 'DD/MM/YYYY'));
  return null;
end;
$$;
drop trigger if exists foto_registro on public.foto;
create trigger foto_registro after delete on public.foto
  for each row execute function public.registro_foto();

-- Voci della cartella chirurgica eliminate
create or replace function public.registro_cartella()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.animali where id = old.animale_id) then return null; end if;
  perform public.scrivi_registro('Voce di chirurgia eliminata',
    coalesce(public.nome_paziente(old.animale_id), '?') || ', voce del ' || to_char(old.data_voce, 'DD/MM/YYYY'));
  return null;
end;
$$;
drop trigger if exists cartella_registro on public.cartella_privata;
create trigger cartella_registro after delete on public.cartella_privata
  for each row execute function public.registro_cartella();

-- Risposte ai clienti eliminate
create or replace function public.registro_commenti()
returns trigger language plpgsql security definer set search_path = public as $$
declare a uuid;
begin
  select animale_id into a from public.foto where id = old.foto_id;
  if a is null then return null; end if; -- foto eliminata insieme alla risposta
  perform public.scrivi_registro('Risposta eliminata',
    coalesce(public.nome_paziente(a), '?') || ': "' || left(old.testo, 60) || '"');
  return null;
end;
$$;
drop trigger if exists commenti_registro on public.commenti;
create trigger commenti_registro after delete on public.commenti
  for each row execute function public.registro_commenti();

-- Ferie
create or replace function public.registro_ferie()
returns trigger language plpgsql security definer set search_path = public as $$
declare sost text;
begin
  if new.sostituto_id is not distinct from old.sostituto_id and new.ferie_fino is not distinct from old.ferie_fino then
    return null;
  end if;
  if new.sostituto_id is null then
    perform public.scrivi_registro('Ferie finite', new.nome);
  else
    select nome into sost from public.staff where user_id = new.sostituto_id;
    perform public.scrivi_registro('Ferie', new.nome || ' fino al ' || coalesce(to_char(new.ferie_fino, 'DD/MM/YYYY'), '?')
      || ', sostituto ' || coalesce(sost, '?'));
  end if;
  return null;
end;
$$;
drop trigger if exists staff_registro on public.staff;
create trigger staff_registro after update on public.staff
  for each row execute function public.registro_ferie();

-- ---------- Clienti inattivi (solo responsabile) ----------
-- Ultima attività = l'ultima tra: ultimo accesso, ultima foto, creazione del cliente
create or replace function public.clienti_inattivi(giorni int)
returns table (id uuid, nome text, codice text, ultimo_accesso timestamptz, ultima_foto timestamptz, animali int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_responsabile() then raise exception 'Solo il responsabile'; end if;
  return query
    select c.id, c.nome, c.codice, u.last_sign_in_at,
           (select max(f.creato_il) from public.foto f join public.animali a on a.id = f.animale_id where a.cliente_id = c.id),
           (select count(*)::int from public.animali a where a.cliente_id = c.id)
      from public.clienti c
      left join auth.users u on u.id = c.user_id
     where greatest(c.creato_il, coalesce(u.last_sign_in_at, c.creato_il),
             coalesce((select max(f.creato_il) from public.foto f join public.animali a on a.id = f.animale_id
                        where a.cliente_id = c.id), c.creato_il)) < now() - make_interval(days => giorni)
     order by 4 nulls first, 2;
end;
$$;

-- ---------- Statistiche (solo responsabile) ----------
create or replace function public.statistiche()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.is_responsabile() then raise exception 'Solo il responsabile'; end if;
  select jsonb_build_object(
    -- Foto delle ultime 8 settimane (lunedì di ogni settimana)
    'settimane', (
      select jsonb_agg(jsonb_build_object('inizio', s.inizio,
        'proprietari', (select count(*) from public.foto f where f.autore_ruolo = 'proprietario'
                          and f.creato_il >= s.inizio and f.creato_il < s.inizio + interval '7 days'),
        'clinica', (select count(*) from public.foto f where f.autore_ruolo = 'clinica'
                          and f.creato_il >= s.inizio and f.creato_il < s.inizio + interval '7 days'))
        order by s.inizio)
      from (select generate_series(date_trunc('week', now()) - interval '7 weeks', date_trunc('week', now()), interval '1 week') as inizio) s),
    -- Per ogni veterinario, ultimi 30 giorni
    'veterinari', (
      select jsonb_agg(jsonb_build_object(
        'nome', st.nome,
        'pazienti', (select count(*) from public.animali a where a.veterinario_id = st.user_id),
        'foto_ricevute', (select count(*) from public.foto f join public.animali a on a.id = f.animale_id
                           where a.veterinario_id = st.user_id and f.autore_ruolo = 'proprietario'
                             and f.creato_il > now() - interval '30 days'),
        'viste', (select count(*) from public.foto f where f.vista_da = st.user_id and f.autore_ruolo = 'proprietario'
                    and f.creato_il > now() - interval '30 days'),
        'ore_mediana', (select round((percentile_cont(0.5) within group (order by extract(epoch from f.vista_il - f.creato_il)::float8) / 3600)::numeric, 1)
                          from public.foto f where f.vista_da = st.user_id and f.autore_ruolo = 'proprietario'
                            and f.creato_il > now() - interval '30 days'),
        'risposte', (select count(*) from public.commenti c where c.autore = st.user_id
                       and c.creato_il > now() - interval '30 days'))
        order by st.nome)
      from public.staff st),
    'da_vedere', (select count(*) from public.foto f where f.vista_il is null and f.autore_ruolo = 'proprietario'),
    'clienti', (select count(*) from public.clienti),
    'pazienti', (select count(*) from public.animali),
    'urgenti', (select count(*) from public.animali where urgente)
  ) into r;
  return r;
end;
$$;

revoke execute on function public.clienti_inattivi(int), public.statistiche() from public, anon;
grant execute on function public.clienti_inattivi(int), public.statistiche() to authenticated;
