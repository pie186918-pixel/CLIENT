-- =====================================================================
-- Aggiornamento 3: cartella chirurgica privata
-- Foto e note per paziente visibili SOLO al personale della clinica.
-- Il proprietario non le vede, non sa che esistono e non riceve avvisi.
-- Incolla in Supabase > SQL Editor e premi "Run". Va eseguito una volta sola.
-- =====================================================================

-- Ogni voce: una data, una nota e/o alcune foto
create table if not exists public.cartella_privata (
  id         uuid primary key default gen_random_uuid(),
  animale_id uuid not null references public.animali(id) on delete cascade,
  data_voce  date not null default current_date,
  nota       text,
  percorsi   text[] not null default '{}',
  autore     uuid references auth.users(id) on delete set null,
  creato_il  timestamptz not null default now(),
  constraint cartella_non_vuota check (coalesce(btrim(nota), '') <> '' or cardinality(percorsi) > 0)
);

create index if not exists cartella_animale_idx on public.cartella_privata(animale_id, data_voce desc);

-- L'autore lo decide il database, non il sito
create or replace function public.imposta_autore_cartella()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.autore := auth.uid();
  return new;
end;
$$;

drop trigger if exists cartella_autore on public.cartella_privata;
create trigger cartella_autore before insert on public.cartella_privata
  for each row execute function public.imposta_autore_cartella();

-- ---------- Permessi: solo personale ----------
revoke all on public.cartella_privata from anon;
grant select, insert, update, delete on public.cartella_privata to authenticated;

alter table public.cartella_privata enable row level security;

drop policy if exists "cartella: solo personale" on public.cartella_privata;
create policy "cartella: solo personale" on public.cartella_privata
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

-- ---------- Spazio file separato (privato, solo personale) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cartella', 'cartella', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "cartella file: lettura" on storage.objects;
create policy "cartella file: lettura" on storage.objects
  for select to authenticated using (bucket_id = 'cartella' and public.is_staff());

drop policy if exists "cartella file: caricamento" on storage.objects;
create policy "cartella file: caricamento" on storage.objects
  for insert to authenticated with check (bucket_id = 'cartella' and public.is_staff());

drop policy if exists "cartella file: eliminazione" on storage.objects;
create policy "cartella file: eliminazione" on storage.objects
  for delete to authenticated using (bucket_id = 'cartella' and public.is_staff());
