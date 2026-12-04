-- =====================================================================
-- Aggiornamento 2: veterinario di riferimento e notifiche
-- Incolla in Supabase > SQL Editor e premi "Run". Va eseguito una volta sola.
-- =====================================================================

-- Ogni animale può avere un veterinario di riferimento
alter table public.animali
  add column if not exists veterinario_id uuid references public.staff(user_id) on delete set null;

-- Iscrizioni alle notifiche (una per telefono/browser)
create table if not exists public.notifiche_push (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint   text not null,
  iscrizione jsonb not null,
  creato_il  timestamptz not null default now(),
  unique (user_id, endpoint)
);

alter table public.notifiche_push enable row level security;

drop policy if exists "notifiche: proprie" on public.notifiche_push;
create policy "notifiche: proprie" on public.notifiche_push
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.notifiche_push to authenticated;
