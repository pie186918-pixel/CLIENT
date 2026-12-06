-- =====================================================================
-- Aggiornamento 7: informativa privacy e "Da vedere" per il veterinario giusto
-- Va eseguito DOPO l'aggiornamento 6.
-- Incolla in Supabase > SQL Editor e premi "Run". Si può rieseguire senza problemi.
-- =====================================================================

-- Quando il cliente ha letto l'informativa (premendo "Ho letto")
alter table public.clienti add column if not exists privacy_il timestamptz;

-- Il cliente può segnare SOLO la propria lettura, non cambiare altro
create or replace function public.accetta_privacy()
returns void language sql security definer set search_path = public as $$
  update public.clienti set privacy_il = now()
   where user_id = auth.uid() and privacy_il is null;
$$;
revoke all on function public.accetta_privacy() from public, anon;
grant execute on function public.accetta_privacy() to authenticated;

-- Le foto nuove diventano "viste" solo quando le apre il veterinario di riferimento.
-- Se l'animale non ha un veterinario di riferimento, basta chiunque della clinica.
create or replace function public.segna_viste(animale uuid)
returns void language plpgsql security definer set search_path = public as $$
declare vet uuid;
begin
  if not public.is_staff() then return; end if;
  select veterinario_id into vet from public.animali where id = animale;
  if vet is not null and vet <> auth.uid() then return; end if;
  update public.foto set vista_il = now(), vista_da = auth.uid()
   where animale_id = animale and vista_il is null;
end;
$$;
revoke execute on function public.segna_viste(uuid) from public, anon;
grant execute on function public.segna_viste(uuid) to authenticated;
