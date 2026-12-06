-- =====================================================================
-- Aggiornamento 8: video brevi (massimo 5 secondi, compressi dal sito)
-- Gli spazi "foto" e "cartella" accettano anche video MP4 e WebM.
-- Incolla in Supabase > SQL Editor e premi "Run". Si può rieseguire senza problemi.
-- =====================================================================

update storage.buckets
   set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'],
       file_size_limit = 10485760  -- 10 MB per file: i video compressi pesano molto meno
 where id in ('foto', 'cartella');

-- Controllo: deve mostrare le due righe con i video tra i tipi permessi
select id, allowed_mime_types, file_size_limit from storage.buckets where id in ('foto', 'cartella');
