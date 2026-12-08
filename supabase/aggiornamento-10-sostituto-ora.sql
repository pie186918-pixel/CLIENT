-- =====================================================================
-- Aggiornamento 10: sostituto quando un veterinario è in ferie,
-- e ora dello scatto sulle foto.
-- Incolla in Supabase > SQL Editor e premi "Run". Si può rieseguire senza problemi.
-- =====================================================================

-- ---------- Sostituto per le ferie ----------
-- Finché è impostato (e fino al giorno "ferie_fino" compreso) il sostituto
-- riceve gli avvisi dei pazienti del veterinario in ferie e può segnare le foto come viste.
alter table public.staff add column if not exists sostituto_id uuid references public.staff(user_id) on delete set null;
alter table public.staff add column if not exists ferie_fino date;

-- Chi segue davvero i pazienti di un veterinario oggi: lui o il suo sostituto
create or replace function public.vet_effettivo(v uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when s.sostituto_id is not null and (s.ferie_fino is null or s.ferie_fino >= current_date)
                then s.sostituto_id else s.user_id end
      from public.staff s where s.user_id = v), v);
$$;

-- Impostare o togliere le ferie: lo fa il veterinario per sé, il responsabile per chiunque
create or replace function public.imposta_ferie(vet uuid, sostituto uuid, fino date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (vet = auth.uid() or public.is_responsabile()) then
    raise exception 'Puoi cambiare solo le tue ferie';
  end if;
  if sostituto is null then
    update public.staff set sostituto_id = null, ferie_fino = null where user_id = vet;
    return;
  end if;
  if sostituto = vet then raise exception 'Il sostituto deve essere un altro veterinario'; end if;
  if not exists (select 1 from public.staff where user_id = sostituto) then
    raise exception 'Sostituto non trovato';
  end if;
  -- Chi è in ferie non può fare da sostituto
  if exists (select 1 from public.staff where user_id = sostituto and sostituto_id is not null
               and (ferie_fino is null or ferie_fino >= current_date)) then
    raise exception 'Questo veterinario è in ferie: scegline un altro';
  end if;
  if fino is not null and fino < current_date then
    raise exception 'La data di fine ferie è già passata';
  end if;
  update public.staff set sostituto_id = sostituto, ferie_fino = fino where user_id = vet;
end;
$$;

-- Le foto nuove le può segnare come viste anche il sostituto
create or replace function public.segna_viste(animale uuid)
returns void language plpgsql security definer set search_path = public as $$
declare vet uuid;
begin
  if not public.is_staff() then return; end if;
  select veterinario_id into vet from public.animali where id = animale;
  if vet is not null and vet <> auth.uid() and public.vet_effettivo(vet) <> auth.uid() then return; end if;
  update public.foto set vista_il = now(), vista_da = auth.uid()
   where animale_id = animale and vista_il is null;
end;
$$;

revoke execute on function public.vet_effettivo(uuid), public.imposta_ferie(uuid, uuid, date), public.segna_viste(uuid) from public, anon;
grant execute on function public.vet_effettivo(uuid), public.imposta_ferie(uuid, uuid, date), public.segna_viste(uuid) to authenticated;

-- ---------- Ora dello scatto ----------
-- Data e ora in cui è stata scattata la foto (se il telefono la dà), mostrate sulla foto.
alter table public.foto add column if not exists scattata_il timestamptz;
