-- =====================================================================
-- Aggiornamento 12: "Segnala un problema" (dal pulsante Account).
-- La segnalazione finisce nel Registro attività (aggiornamento 11) con il modello di telefono.
-- Incolla in Supabase > SQL Editor e premi "Run". Si può rieseguire senza problemi.
-- =====================================================================

create or replace function public.segnala_problema(testo text, dispositivo text)
returns void language plpgsql security definer set search_path = public as $$
declare t text := left(trim(coalesce(testo, '')), 1000);
begin
  if auth.uid() is null then raise exception 'Accesso scaduto, rientra'; end if;
  if length(t) < 3 then raise exception 'Scrivi cosa non funziona'; end if;
  -- Al massimo 5 segnalazioni all'ora per persona
  if (select count(*) from public.registro
       where chi = auth.uid() and azione = 'Problema segnalato' and quando > now() - interval '1 hour') >= 5 then
    raise exception 'Hai già mandato molte segnalazioni: riprova più tardi';
  end if;
  perform public.scrivi_registro('Problema segnalato',
    t || ' — ' || left(coalesce(nullif(trim(dispositivo), ''), 'dispositivo sconosciuto'), 300));
end;
$$;
revoke execute on function public.segnala_problema(text, text) from public, anon;
grant execute on function public.segnala_problema(text, text) to authenticated;
