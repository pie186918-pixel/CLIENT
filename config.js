// =====================================================================
// Impostazioni — compila questi valori dopo aver creato il progetto
// Supabase (Project Settings > API). La chiave "anon"/"publishable"
// è pubblica per natura: la sicurezza la fanno i permessi del database.
// NON mettere mai qui la chiave "service_role" / "secret".
// =====================================================================

export const SUPABASE_URL = "https://qekkazatmqkrjrfabyvo.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_x27YjCW4E5I1ymjopBBkew_pKSHzlb2";

export const NOME_CLINICA = "Crochi";

// Deve essere uguale a EMAIL_DOMINIO nella funzione gestione-clienti
export const EMAIL_DOMINIO = "clienti.vetgallery.app";

// Nomi delle Edge Functions come appaiono su Supabase
export const FUNZIONE_GESTIONE = "gestione-clienti-";
export const FUNZIONE_NOTIFICHE = "notifiche";
// Foto e video nuovi su Backblaze B2 (vedi supabase/functions/archivio)
export const FUNZIONE_ARCHIVIO = "archivio";

// Chiave pubblica per le notifiche (quella privata sta solo nei Secrets di Supabase)
export const VAPID_PUBLIC_KEY = "BB9mb9qx7VUaIGAdSmJol-vo-62D5Su4F3rJp_RL6GqgTd8J28cdoItZhN4Kndo_TPFQcZt1fqlh_aT-a7Znjy4";
