-- =====================================================================
-- Aggiornamento 1: ruoli "responsabile" e "veterinario" (sezione Gestione)
-- Incolla in Supabase > SQL Editor e premi "Run". Va eseguito una volta sola.
-- =====================================================================

alter table public.staff add column if not exists email text;
alter table public.staff add column if not exists ruolo text not null default 'veterinario';

do $$ begin
  alter table public.staff add constraint staff_ruolo_check
    check (ruolo in ('responsabile', 'veterinario'));
exception when duplicate_object then null;
end $$;

-- Copia le email degli account già esistenti
update public.staff s set email = u.email
from auth.users u where u.id = s.user_id and s.email is null;

-- Gli account della clinica creati finora diventano responsabili
update public.staff set ruolo = 'responsabile';
