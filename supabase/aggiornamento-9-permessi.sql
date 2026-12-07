-- =====================================================================
-- Aggiornamento 9: chi può eliminare clienti e animali
-- • Il responsabile può eliminare tutto.
-- • Un veterinario può eliminare un animale solo se è il suo veterinario
--   di riferimento, e un cliente solo se tutti i suoi animali sono suoi.
-- Incolla in Supabase > SQL Editor e premi "Run". Si può rieseguire senza problemi.
-- =====================================================================

create or replace function public.is_responsabile()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff where user_id = auth.uid() and ruolo = 'responsabile');
$$;

create or replace function public.puo_eliminare_cliente(c uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_responsabile()
      or (public.is_staff()
          and exists (select 1 from public.animali where cliente_id = c)
          and not exists (select 1 from public.animali
                           where cliente_id = c and veterinario_id is distinct from auth.uid()));
$$;

grant execute on function public.is_responsabile(), public.puo_eliminare_cliente(uuid) to authenticated;
revoke execute on function public.is_responsabile(), public.puo_eliminare_cliente(uuid) from anon;

-- Clienti: la clinica legge, crea e modifica; elimina secondo la regola sopra
drop policy if exists "clienti: clinica" on public.clienti;
drop policy if exists "clienti: clinica lettura" on public.clienti;
create policy "clienti: clinica lettura" on public.clienti
  for select to authenticated using (public.is_staff());
drop policy if exists "clienti: clinica inserimento" on public.clienti;
create policy "clienti: clinica inserimento" on public.clienti
  for insert to authenticated with check (public.is_staff());
drop policy if exists "clienti: clinica modifica" on public.clienti;
create policy "clienti: clinica modifica" on public.clienti
  for update to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "clienti: clinica eliminazione" on public.clienti;
create policy "clienti: clinica eliminazione" on public.clienti
  for delete to authenticated using (public.puo_eliminare_cliente(id));

-- Animali: la clinica legge, crea e modifica; elimina il responsabile o il veterinario di riferimento
drop policy if exists "animali: clinica" on public.animali;
drop policy if exists "animali: clinica lettura" on public.animali;
create policy "animali: clinica lettura" on public.animali
  for select to authenticated using (public.is_staff());
drop policy if exists "animali: clinica inserimento" on public.animali;
create policy "animali: clinica inserimento" on public.animali
  for insert to authenticated with check (public.is_staff());
drop policy if exists "animali: clinica modifica" on public.animali;
create policy "animali: clinica modifica" on public.animali
  for update to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "animali: clinica eliminazione" on public.animali;
create policy "animali: clinica eliminazione" on public.animali
  for delete to authenticated using (public.is_responsabile() or veterinario_id = auth.uid());
