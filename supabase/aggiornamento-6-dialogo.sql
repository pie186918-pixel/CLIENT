-- =====================================================================
-- Aggiornamento 6: foto "da vedere", richiesta di foto, risposte della
-- clinica, prossimo controllo e disegni sulle foto.
-- Incolla in Supabase > SQL Editor e premi "Run". Si può rieseguire senza problemi.
-- =====================================================================

-- ---------- Foto da vedere ----------
-- Le foto dei proprietari restano "nuove" finché qualcuno della clinica apre la pagina dell'animale.
alter table public.foto add column if not exists vista_il timestamptz;
alter table public.foto add column if not exists vista_da uuid references auth.users(id) on delete set null;

-- Le foto già presenti contano come viste
update public.foto set vista_il = coalesce(vista_il, creato_il) where vista_il is null;

create index if not exists foto_da_vedere_idx on public.foto(creato_il) where vista_il is null;

-- Solo la clinica decide se una foto è vista; le foto della clinica nascono già viste
create or replace function public.proteggi_vista_foto()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if public.is_staff() then
      new.vista_il := now(); new.vista_da := auth.uid();
    else
      new.vista_il := null; new.vista_da := null;
    end if;
  elsif not public.is_staff() then
    new.vista_il := old.vista_il; new.vista_da := old.vista_da;
  end if;
  return new;
end;
$$;

drop trigger if exists foto_vista on public.foto;
create trigger foto_vista before insert or update on public.foto
  for each row execute function public.proteggi_vista_foto();

-- Segna viste le foto solo se le apre il veterinario di riferimento (o chiunque, se non c'è)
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

-- ---------- Richiesta di una nuova foto e prossimo controllo ----------
alter table public.animali add column if not exists foto_richiesta_il timestamptz;
alter table public.animali add column if not exists prossimo_controllo date;

-- Quando il proprietario carica una foto, la richiesta si chiude da sola
create or replace function public.chiudi_richiesta_foto()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.autore_ruolo = 'proprietario' then
    update public.animali set foto_richiesta_il = null
     where id = new.animale_id and foto_richiesta_il is not null;
  end if;
  return new;
end;
$$;

drop trigger if exists foto_chiudi_richiesta on public.foto;
create trigger foto_chiudi_richiesta after insert on public.foto
  for each row execute function public.chiudi_richiesta_foto();

-- ---------- Controllo d'accesso per singola foto ----------
create or replace function public.puo_vedere_foto(f uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.foto where id = f and public.puo_vedere_animale(animale_id));
$$;

-- ---------- Risposte della clinica sotto le foto ----------
create table if not exists public.commenti (
  id        uuid primary key default gen_random_uuid(),
  foto_id   uuid not null references public.foto(id) on delete cascade,
  testo     text not null check (char_length(btrim(testo)) between 1 and 1000),
  autore    uuid references auth.users(id) on delete set null,
  creato_il timestamptz not null default now()
);
create index if not exists commenti_foto_idx on public.commenti(foto_id, creato_il);

create or replace function public.imposta_autore_commento()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.autore := auth.uid();
  new.creato_il := now();
  return new;
end;
$$;
drop trigger if exists commento_autore on public.commenti;
create trigger commento_autore before insert on public.commenti
  for each row execute function public.imposta_autore_commento();

revoke all on public.commenti from anon;
grant select, insert, delete on public.commenti to authenticated;
alter table public.commenti enable row level security;

drop policy if exists "commenti: lettura" on public.commenti;
create policy "commenti: lettura" on public.commenti
  for select to authenticated using (public.puo_vedere_foto(foto_id));
drop policy if exists "commenti: scrive la clinica" on public.commenti;
create policy "commenti: scrive la clinica" on public.commenti
  for insert to authenticated with check (public.is_staff() and public.puo_vedere_foto(foto_id));
drop policy if exists "commenti: elimina la clinica" on public.commenti;
create policy "commenti: elimina la clinica" on public.commenti
  for delete to authenticated using (public.is_staff());

-- ---------- Disegni sulle foto ----------
-- Un disegno per foto: un'immagine trasparente salvata accanto alla foto e mostrata sopra.
create table if not exists public.disegni (
  foto_id   uuid primary key references public.foto(id) on delete cascade,
  percorso  text not null,
  autore    uuid references auth.users(id) on delete set null,
  creato_il timestamptz not null default now()
);

create or replace function public.imposta_autore_disegno()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.autore := auth.uid();
  new.creato_il := now();
  return new;
end;
$$;
drop trigger if exists disegno_autore on public.disegni;
create trigger disegno_autore before insert or update on public.disegni
  for each row execute function public.imposta_autore_disegno();

revoke all on public.disegni from anon;
grant select, insert, update, delete on public.disegni to authenticated;
alter table public.disegni enable row level security;

drop policy if exists "disegni: lettura" on public.disegni;
create policy "disegni: lettura" on public.disegni
  for select to authenticated using (public.puo_vedere_foto(foto_id));
drop policy if exists "disegni: nuovo" on public.disegni;
create policy "disegni: nuovo" on public.disegni
  for insert to authenticated with check (public.puo_vedere_foto(foto_id));
-- Un disegno lo cambia o lo toglie chi l'ha fatto oppure la clinica
drop policy if exists "disegni: modifica" on public.disegni;
create policy "disegni: modifica" on public.disegni
  for update to authenticated using (public.is_staff() or autore = auth.uid())
  with check (public.puo_vedere_foto(foto_id));
drop policy if exists "disegni: eliminazione" on public.disegni;
create policy "disegni: eliminazione" on public.disegni
  for delete to authenticated using (public.is_staff() or autore = auth.uid());

grant execute on function public.segna_viste(uuid), public.puo_vedere_foto(uuid) to authenticated;
revoke execute on function public.segna_viste(uuid) from anon;
