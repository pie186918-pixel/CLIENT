# Galleria pazienti

Sito per seguire nel tempo la guarigione delle ferite dei pazienti della clinica.
La clinica crea i clienti e i loro animali; clinica e proprietari caricano foto con data e note.

## Come funziona

- **Clinica**: entra con email e password. Crea i clienti, genera codice e password,
  aggiunge gli animali, carica ed elimina foto, rigenera le password perse.
- **Proprietario**: entra con *codice cliente* (es. `FIDO-482`: nome dell'animale + 3 cifre;
  i codici vecchi tipo `K7M4-Q2XP` funzionano ancora) e password (iniziale tipo `mela4721`: una parola + 4 cifre).
  Vede solo i propri animali e può caricare foto.
- Ogni foto ha data, note, "giorno N" dal primo controllo e chi l'ha caricata.
  Si possono confrontare due foto affiancate.
- Le foto vengono ridimensionate prima del caricamento e restano private
  (si vedono solo con link temporanei, solo da chi ne ha diritto).

## File

| File | Cosa contiene |
|---|---|
| `index.html`, `style.css`, `app.js` | Il sito |
| `config.js` | Indirizzo e chiave pubblica di Supabase da compilare |
| `supabase/schema.sql` | Tabelle, permessi e spazio foto |
| `supabase/functions/gestione-clienti/index.ts` | Crea clienti, genera e resetta password |

## Messa in funzione

1. Crea un progetto su [Supabase](https://supabase.com) (regione Europa).
2. **SQL Editor** → incolla `supabase/schema.sql` → **Run**.
3. **Edge Functions** → nuova funzione da editor chiamata `gestione-clienti`
   → incolla `supabase/functions/gestione-clienti/index.ts` → **Deploy**.
4. **Authentication → Users → Add user**: crea il tuo account (spunta la conferma automatica),
   poi nel SQL Editor esegui:
   ```sql
   insert into public.staff (user_id, nome)
   select id, 'Il tuo nome' from auth.users where email = 'tua@email.it';
   ```
5. **Authentication → Sign In / Providers**: disattiva le nuove registrazioni
   (*Allow new users to sign up*), così solo la clinica crea gli account.
6. **Project Settings → API**: copia *Project URL* e chiave *anon/publishable* in `config.js`.
   Non usare mai la chiave *service_role/secret* nel sito.
7. GitHub → **Settings → Pages** → pubblica dal branch `main`, cartella principale.

## Privacy

Il sito contiene foto e dati dei clienti: va raccolto il loro consenso
e conviene tenere il progetto Supabase in una regione europea.

## Aggiornamenti

- `supabase/aggiornamento-1-gestione.sql`: ruoli responsabile/veterinario e sezione Gestione.
- `supabase/aggiornamento-2-notifiche.sql`: veterinario di riferimento e notifiche.
  Serve anche la funzione `supabase/functions/notifiche/index.ts` (nome: `notifiche`)
  e i Secrets `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`. La chiave pubblica è anche in `config.js`.
  Su iPhone le notifiche funzionano solo se il sito è aggiunto alla schermata Home.
- `supabase/aggiornamento-3-cartella-chirurgica.sql`: scheda **🔒 Cartella chirurgica** per ogni paziente,
  con foto e note visibili solo al personale (tabella `cartella_privata`, spazio file `cartella`).
  Il proprietario non la vede e non riceve avvisi. Conviene ridistribuire anche `gestione-clienti`,
  così eliminando un cliente si cancellano anche questi file.
- Pulsante **🔑** in alto: clienti e personale possono cambiare la propria password (almeno 8 caratteri).
  I nuovi codici cliente nel formato `FIDO-482` richiedono la funzione `gestione-clienti` aggiornata su Supabase.
- `supabase/aggiornamento-4-lingua.sql`: lingua del cliente (italiano/inglese).
- `supabase/aggiornamento-5-spazio.sql`: riquadro **Spazio per le foto** in Gestione (solo personale).
  Nella cartella chirurgica si caricano al massimo 10 foto per voce.
- `supabase/aggiornamento-6-dialogo.sql`: foto **Da vedere** per la clinica, **Chiedi una foto**, risposte della clinica sotto le foto,
  **prossimo controllo** e **disegni** sulle foto. Vanno ridistribuite le funzioni `notifiche` e `gestione-clienti`.
- `supabase/aggiornamento-7-privacy.sql`: informativa privacy letta dal cliente e "Da vedere" segnato solo dal veterinario di riferimento.
- `privacy.js`: testo dell'informativa (dati tenuti 12 mesi dall'ultima attività: il responsabile elimina i più vecchi da Gestione → Clienti inattivi).
- La libreria Supabase è fissata alla versione 2.120.0 in `app.js`.
- `supabase/aggiornamento-8-video.sql`: video brevi. Il sito li comprime prima di caricarli (primi 5 secondi, 640 px, senza audio, circa 0,1-0,4 MB).
- `supabase/aggiornamento-9-permessi.sql`: il responsabile elimina tutti i clienti; un veterinario solo quelli con animali tutti suoi. Rimuovendo un veterinario si sceglie a chi passare i suoi pazienti.
- **Backblaze B2** (10 GB gratis, senza carta): foto e video nuovi vanno su Backblaze, quelli vecchi restano su Supabase.
  Serve la funzione `supabase/functions/archivio/index.ts` (nome: `archivio`, con **Verify JWT spento**)
  e i Secrets `B2_KEY_ID`, `B2_APP_KEY`, `B2_BUCKET`, `B2_ENDPOINT` (es. `https://s3.eu-central-003.backblazeb2.com`), `B2_REGION` (es. `eu-central-003`).
  Il bucket su Backblaze deve essere **privato**. I file su Backblaze hanno percorsi che iniziano con `b2/`.
  I video ora sono in 720p con l'audio (circa 1,5-2 MB per 5 secondi), le foto fino a 2400 px.
- `supabase/aggiornamento-10-sostituto-ora.sql`: **ferie e sostituto** e **ora dello scatto** sulle foto.
  Ogni veterinario imposta le ferie da **Account → Vado in ferie** (il responsabile anche per gli altri, da Gestione → Ferie):
  sceglie il sostituto e l'ultimo giorno. Il sostituto riceve gli avvisi dei pazienti, li vede in "Solo i miei pazienti"
  e può segnare le foto come viste. Il giorno dopo la fine tutto torna da solo. Va ridistribuita la funzione `notifiche`.
  Su ogni foto compaiono data e ora dello scatto (lette dalla foto stessa; l'ora c'è solo se lo scatto è del giorno scelto).
- `supabase/aggiornamento-11-urgenti-registro-statistiche.sql`: **pazienti urgenti** (pulsante nella pagina del paziente, riquadro in cima alla lista),
  e in Gestione (solo responsabile) **Statistiche**, **Clienti inattivi** e **Registro attività**.
  Il registro lo scrivono il database (pazienti, foto, chirurgia, risposte, ferie) e la funzione `gestione-clienti-` (clienti e personale): va ridistribuita.
- `supabase/aggiornamento-12-segnala-problema.sql`: **Segnala un problema** (Account): finisce nel Registro attività con il tipo di telefono.
  I clienti, dopo "Ho letto" della privacy, vedono una pagina rossa su quando chiamare subito il veterinario (rileggibile da Account).
