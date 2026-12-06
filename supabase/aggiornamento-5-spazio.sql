-- =====================================================================
-- Aggiornamento 5: spazio usato (riquadro in Gestione)
-- Restituisce quanto occupano le foto condivise, la cartella chirurgica
-- e il database. Può chiamarla solo il personale della clinica.
-- Incolla in Supabase > SQL Editor e premi "Run". Si può rieseguire senza problemi.
-- =====================================================================

create or replace function public.uso_spazio()
returns table (
  byte_foto bigint, numero_foto bigint,
  byte_cartella bigint, numero_cartella bigint,
  byte_database bigint
)
language plpgsql security definer set search_path = public, storage as $$
begin
  if not public.is_staff() then
    raise exception 'Solo il personale della clinica';
  end if;
  return query
  select
    coalesce(sum((o.metadata->>'size')::bigint) filter (where o.bucket_id = 'foto'), 0)::bigint,
    count(*) filter (where o.bucket_id = 'foto'),
    coalesce(sum((o.metadata->>'size')::bigint) filter (where o.bucket_id = 'cartella'), 0)::bigint,
    count(*) filter (where o.bucket_id = 'cartella'),
    pg_database_size(current_database())
  from storage.objects o;
end;
$$;

revoke all on function public.uso_spazio() from public, anon;
grant execute on function public.uso_spazio() to authenticated;
