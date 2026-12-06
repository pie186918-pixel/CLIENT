-- =====================================================================
-- Aggiornamento 4: lingua del cliente (italiano o inglese)
-- La clinica la sceglie quando crea il cliente; il cliente può cambiarla
-- con il pulsante IT/EN. Serve anche per le notifiche nella lingua giusta.
-- Incolla in Supabase > SQL Editor e premi "Run". Si può rieseguire senza problemi.
-- =====================================================================

alter table public.clienti add column if not exists lingua text not null default 'it';

alter table public.clienti drop constraint if exists clienti_lingua_check;
alter table public.clienti add constraint clienti_lingua_check check (lingua in ('it', 'en'));

-- Il cliente può cambiare SOLO la propria lingua (non il resto della sua scheda)
create or replace function public.imposta_lingua(nuova text)
returns void language sql security definer set search_path = public as $$
  update public.clienti
     set lingua = case when nuova = 'en' then 'en' else 'it' end
   where user_id = auth.uid();
$$;

revoke all on function public.imposta_lingua(text) from public, anon;
grant execute on function public.imposta_lingua(text) to authenticated;
