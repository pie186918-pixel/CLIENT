-- =====================================================================
-- VetGallery — schema del database
-- Incolla tutto questo file in Supabase > SQL Editor e premi "Run".
-- =====================================================================

-- ---------- Tabelle ----------

-- Account della clinica (veterinari e personale)
create table if not exists public.staff (
  user_id   uuid primary key references auth.users(id) on delete cascade,
  nome      text not null default '',
  email     text,
  ruolo     text not null default 'veterinario' check (ruolo in ('responsabile', 'veterinario')),
  creato_il timestamptz not null default now()
);

-- Clienti (proprietari): ognuno ha un codice e un account per entrare
create table if not exists public.clienti (
  id        uuid primary key default gen_random_uuid(),
  codice    text not null unique,
  nome      text not null,
  telefono  text,
  user_id   uuid unique references auth.users(id) on delete set null,
  creato_il timestamptz not null default now()
);

-- Animali: ogni cliente può averne più di uno
create table if not exists public.animali (
  id         uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clienti(id) on delete cascade,
  nome       text not null,
  specie     text,
  razza      text,
  creato_il  timestamptz not null default now()
);

-- Foto: sempre legate a un animale, con data e note
create table if not exists public.foto (
  id           uuid primary key default gen_random_uuid(),
  animale_id   uuid not null references public.animali(id) on delete cascade,
  percorso     text not null,
  data_foto    date not null default current_date,
  note         text,
  caricata_da  uuid references auth.users(id) on delete set null,
  autore_ruolo text not null default 'proprietario',
  creato_il    timestamptz not null default now()
);

create index if not exists animali_cliente_idx on public.animali(cliente_id);
create index if not exists foto_animale_idx on public.foto(animale_id, data_foto desc);

-- ---------- Funzioni di controllo ----------

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff where user_id = auth.uid());
$$;

create or replace function public.mio_cliente_id()
returns uuid language sql stable security definer set search_path = public as $$
  select id from public.clienti where user_id = auth.uid();
$$;

create or replace function public.puo_vedere_animale(a uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_staff()
      or exists (select 1 from public.animali
                 where id = a and cliente_id = public.mio_cliente_id());
$$;

-- Le foto sono salvate come "<id animale>/<nome file>.jpg"
create or replace function public.puo_vedere_percorso(p text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare a uuid;
begin
  begin
    a := split_part(p, '/', 1)::uuid;
  exception when others then
    return false;
  end;
  return public.puo_vedere_animale(a);
end;
$$;

-- Chi carica una foto e con quale ruolo lo decide il database, non il sito
create or replace function public.imposta_autore_foto()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.caricata_da := auth.uid();
  new.autore_ruolo := case when public.is_staff() then 'clinica' else 'proprietario' end;
  return new;
end;
$$;

drop trigger if exists foto_autore on public.foto;
create trigger foto_autore before insert on public.foto
  for each row execute function public.imposta_autore_foto();

-- ---------- Accesso dal sito (Data API) ----------
-- Serve se il progetto non dà accesso automatico alle nuove tabelle.
-- I permessi veri li decidono le regole RLS qui sotto.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.staff, public.clienti, public.animali, public.foto to authenticated;
grant execute on function public.is_staff(), public.mio_cliente_id(),
  public.puo_vedere_animale(uuid), public.puo_vedere_percorso(text) to authenticated;

-- ---------- Permessi (Row Level Security) ----------

alter table public.staff   enable row level security;
alter table public.clienti enable row level security;
alter table public.animali enable row level security;
alter table public.foto    enable row level security;

drop policy if exists "staff: lettura" on public.staff;
create policy "staff: lettura" on public.staff
  for select to authenticated using (user_id = auth.uid() or public.is_staff());

drop policy if exists "clienti: clinica" on public.clienti;
create policy "clienti: clinica" on public.clienti
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists "clienti: se stesso" on public.clienti;
create policy "clienti: se stesso" on public.clienti
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "animali: clinica" on public.animali;
create policy "animali: clinica" on public.animali
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists "animali: proprietario" on public.animali;
create policy "animali: proprietario" on public.animali
  for select to authenticated using (cliente_id = public.mio_cliente_id());

drop policy if exists "foto: lettura" on public.foto;
create policy "foto: lettura" on public.foto
  for select to authenticated using (public.puo_vedere_animale(animale_id));

drop policy if exists "foto: inserimento" on public.foto;
create policy "foto: inserimento" on public.foto
  for insert to authenticated with check (public.puo_vedere_animale(animale_id));

drop policy if exists "foto: modifica" on public.foto;
create policy "foto: modifica" on public.foto
  for update to authenticated
  using (public.is_staff() or caricata_da = auth.uid())
  with check (public.puo_vedere_animale(animale_id));

drop policy if exists "foto: eliminazione" on public.foto;
create policy "foto: eliminazione" on public.foto
  for delete to authenticated using (public.is_staff() or caricata_da = auth.uid());

-- ---------- Spazio per le foto (privato) ----------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('foto', 'foto', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "foto file: lettura" on storage.objects;
create policy "foto file: lettura" on storage.objects
  for select to authenticated
  using (bucket_id = 'foto' and public.puo_vedere_percorso(name));

drop policy if exists "foto file: caricamento" on storage.objects;
create policy "foto file: caricamento" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'foto' and public.puo_vedere_percorso(name));

drop policy if exists "foto file: eliminazione" on storage.objects;
create policy "foto file: eliminazione" on storage.objects
  for delete to authenticated
  using (bucket_id = 'foto' and (public.is_staff() or owner_id = auth.uid()::text));

-- =====================================================================
-- DOPO aver creato il tuo utente in Authentication > Users,
-- rendilo "clinica" con questa riga (cambia email e nome):
--
-- insert into public.staff (user_id, nome)
-- select id, 'Dott. Rossi' from auth.users where email = 'tua@email.it';
-- =====================================================================
