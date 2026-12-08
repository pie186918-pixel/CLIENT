// =====================================================================
// VetGallery — Edge Function "gestione-clienti"
// Crea i clienti con codice e password, rigenera la password, elimina.
// Solo gli account della clinica (tabella staff) possono usarla.
// Su Supabase la funzione si chiama "gestione-clienti-" (con il trattino finale).
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2";

// Deve essere uguale a EMAIL_DOMINIO in config.js
const EMAIL_DOMINIO = "clienti.vetgallery.app";
// Il personale entra con un nome utente (es. mario.rossi); dietro c'è un'email interna mai usata
const STAFF_DOMINIO = EMAIL_DOMINIO.replace(/^clienti\./, "staff.");
const emailStaff = (utente: string) => `${utente}@${STAFF_DOMINIO}`;
const utenteValido = (u: string) => /^[a-z0-9]+(\.[a-z0-9]+)*$/.test(u) && u.length >= 3 && u.length <= 40;

// deno-lint-ignore no-explicit-any
async function utenteLibero(admin: any, base: string): Promise<string> {
  for (let n = 2; n < 50; n++) {
    const prova = `${base}${n}`;
    const { data } = await admin.from("staff").select("user_id").eq("email", emailStaff(prova)).maybeSingle();
    if (!data) return prova;
  }
  return `${base}${Date.now() % 1000}`;
}

// Registro attività (aggiornamento 11): se la tabella non c'è ancora, non succede niente
// deno-lint-ignore no-explicit-any
async function registra(admin: any, chi: string, azione: string, dettaglio: string) {
  try {
    const { data: s } = await admin.from("staff").select("nome").eq("user_id", chi).maybeSingle();
    let nome = s?.nome as string | undefined;
    if (!nome) {
      const { data: c } = await admin.from("clienti").select("nome").eq("user_id", chi).maybeSingle();
      nome = c?.nome ? `Cliente ${c.nome}` : "Sconosciuto";
    }
    await admin.from("registro").insert({ chi, chi_nome: nome, azione, dettaglio });
  } catch {
    // niente: il registro non deve mai bloccare un'azione
  }
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(dati: unknown, status = 200) {
  return new Response(JSON.stringify(dati), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

// Codice facile da ricordare: nome dell'animale + 3 cifre (es. FIDO-482).
// I codici vecchi (es. K7M4-Q2XP) continuano a funzionare.
function prefisso(...nomi: string[]): string {
  for (const n of nomi) {
    const p = String(n ?? "").trim().split(/\s+/)[0].normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toUpperCase().replace(/[^A-Z]/g, "").slice(0, 8);
    if (p.length >= 2) return p;
  }
  return "PET";
}
function treCifre(): string {
  const limite = 65536 - (65536 % 900);
  for (;;) {
    const [n] = crypto.getRandomValues(new Uint16Array(1));
    if (n < limite) return String(100 + (n % 900));
  }
}
const nuovoCodice = (animale: string, cliente: string) => `${prefisso(animale, cliente)}-${treCifre()}`;


// Password iniziale dei clienti: una parola facile + 4 cifre (es. mela4721).
// Il cliente può cambiarla dal pulsante 🔑 del sito.
const PAROLE = (
  "acqua alba albero alce ancora anello ape aquila arancia arco argento aria " +
  "banana barca basilico bosco bottone brezza bruco cacao calma camino campo " +
  "candela canoa capra carota casa castoro cavallo cedro cervo chiave cielo " +
  "ciliegia cigno colle coniglio corallo cotone criceto cuore cuscino delfino " +
  "duna edera faro farfalla fata fico fiore fiume foglia fragola frutta fungo " +
  "gabbiano gatto gelato geco giglio giraffa giugno grano grillo gufo isola " +
  "kiwi lago lampone lana lepre limone lince luna lupo mandorla mango mare " +
  "margherita marmotta mela melone menta miele mirtillo molo montagna mora " +
  "nave neve nido noce nuvola oasi oca oliva onda orso orto ostrica pane panda " +
  "papavero parco passero pera perla pesca pino pioggia ponte porto prato " +
  "quercia radice rana riccio riso roccia rosa rubino salvia sasso scoiattolo " +
  "sedano sentiero sole sorriso stella tartaruga tigre timo topo torta trifoglio " +
  "tulipano uva valle vela vento viola volpe zebra zucca"
).split(" ");
function quattroCifre(): string {
  const limite = 65536 - (65536 % 9000);
  for (;;) {
    const [n] = crypto.getRandomValues(new Uint16Array(1));
    if (n < limite) return String(1000 + (n % 9000));
  }
}
function unaParola(): string {
  const limite = 65536 - (65536 % PAROLE.length);
  for (;;) {
    const [n] = crypto.getRandomValues(new Uint16Array(1));
    if (n < limite) return PAROLE[n % PAROLE.length];
  }
}
const passwordCliente = () => `${unaParola()}${quattroCifre()}`;
// Password iniziale del personale: due parole + 4 cifre (es. melasole4721).
// Un po' più lunga di quella dei clienti perché il personale vede tutti i pazienti.
function nuovaPassword(): string {
  const a = unaParola();
  let b = unaParola();
  while (b === a) b = unaParola();
  return `${a}${b}${quattroCifre()}`;
}
const emailDa = (codice: string) => `${codice.toLowerCase()}@${EMAIL_DOMINIO}`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ errore: "Metodo non consentito" }, 405);

  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );

    // Chi sta chiamando?
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: ud, error: ue } = await admin.auth.getUser(token);
    if (ue || !ud?.user) return json({ errore: "Accesso scaduto, rientra" }, 401);

    const body = await req.json().catch(() => ({}));

    // ---------- Il cliente cambia il proprio nome utente (codice) ----------
    // Esempio: FIDO-354 -> MARIO-R. La password non cambia.
    if (body.azione === "mio_codice") {
      const { data: io } = await admin
        .from("clienti").select("id, codice").eq("user_id", ud.user.id).maybeSingle();
      if (!io) return json({ errore: "Account cliente non trovato" }, 404);
      const nuovo = String(body.codice ?? "").trim().toUpperCase().replace(/[\s-]+/g, "-");
      if (!/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(nuovo) || nuovo.length < 4 || nuovo.length > 30) {
        return json({ errore: "Nome utente non valido: da 4 a 30 tra lettere, numeri e trattini (es. MARIO-R)" }, 400);
      }
      if (nuovo === io.codice) return json({ ok: true, codice: nuovo });
      const { data: preso } = await admin.from("clienti").select("id").eq("codice", nuovo).maybeSingle();
      if (preso) return json({ errore: "Questo nome utente è già usato, scegline un altro" }, 409);
      const { error: ea } = await admin.auth.admin.updateUserById(ud.user.id, { email: emailDa(nuovo), email_confirm: true });
      if (ea) {
        if (/already|exists|registered/i.test(ea.message)) {
          return json({ errore: "Questo nome utente è già usato, scegline un altro" }, 409);
        }
        throw ea;
      }
      const { error: ec } = await admin.from("clienti").update({ codice: nuovo }).eq("id", io.id);
      if (ec) {
        await admin.auth.admin.updateUserById(ud.user.id, { email: emailDa(io.codice), email_confirm: true });
        throw ec;
      }
      await registra(admin, ud.user.id, "Nome utente cambiato dal cliente", `${io.codice} → ${nuovo}`);
      return json({ ok: true, codice: nuovo });
    }

    const { data: staff } = await admin
      .from("staff").select("user_id, ruolo").eq("user_id", ud.user.id).maybeSingle();
    if (!staff) return json({ errore: "Solo la clinica può farlo" }, 403);

    // ---------- Gestione personale (solo responsabile) ----------
    if (String(body.azione ?? "").endsWith("_staff")) {
      if (staff.ruolo !== "responsabile") {
        return json({ errore: "Solo il responsabile può gestire il personale" }, 403);
      }

      if (body.azione === "crea_staff") {
        const nome = String(body.nome ?? "").trim();
        const utente = String(body.utente ?? "").trim().toLowerCase();
        const ruolo = body.ruolo === "responsabile" ? "responsabile" : "veterinario";
        if (!nome) return json({ errore: "Inserisci nome e cognome" }, 400);
        if (!utenteValido(utente)) {
          return json({ errore: "Nome utente non valido: solo lettere minuscole, numeri e punti (es. mario.rossi)" }, 400);
        }
        const email = emailStaff(utente);
        const password = nuovaPassword();
        const { data, error } = await admin.auth.admin.createUser({
          email, password, email_confirm: true, user_metadata: { tipo: "staff", nome },
        });
        if (error) {
          if (/already|exists|registered/i.test(error.message)) {
            const suggerimento = await utenteLibero(admin, utente);
            return json({ errore: `Il nome utente ${utente} è già usato. Proposta: ${suggerimento}`, suggerimento }, 409);
          }
          throw error;
        }
        const { error: ei } = await admin
          .from("staff").insert({ user_id: data.user.id, nome, email, ruolo });
        if (ei) {
          await admin.auth.admin.deleteUser(data.user.id);
          throw ei;
        }
        await registra(admin, ud.user.id, "Account del personale creato", `${nome} (${utente}, ${ruolo})`);
        return json({ nome, utente, ruolo, password });
      }

      const { data: membro } = await admin
        .from("staff").select("user_id, nome, email, ruolo")
        .eq("user_id", body.user_id ?? "").maybeSingle();
      if (!membro) return json({ errore: "Account non trovato" }, 404);

      if (body.azione === "reset_staff") {
        const password = nuovaPassword();
        const { error } = await admin.auth.admin.updateUserById(membro.user_id, { password });
        if (error) throw error;
        await registra(admin, ud.user.id, "Nuova password al personale", membro.nome || "");
        return json({ nome: membro.nome, utente: membro.email, ruolo: membro.ruolo, password });
      }

      // Account vecchio con email vera -> nome utente (la password resta la stessa)
      if (body.azione === "utente_staff") {
        const utente = String(body.utente ?? "").trim().toLowerCase();
        if (!utenteValido(utente)) {
          return json({ errore: "Nome utente non valido: solo lettere minuscole, numeri e punti (es. mario.rossi)" }, 400);
        }
        const email = emailStaff(utente);
        const { error } = await admin.auth.admin.updateUserById(membro.user_id, { email, email_confirm: true });
        if (error) {
          if (/already|exists|registered/i.test(error.message)) {
            const suggerimento = await utenteLibero(admin, utente);
            return json({ errore: `Il nome utente ${utente} è già usato. Proposta: ${suggerimento}`, suggerimento }, 409);
          }
          throw error;
        }
        await admin.from("staff").update({ email }).eq("user_id", membro.user_id);
        await registra(admin, ud.user.id, "Nome utente del personale cambiato", `${membro.nome || ""}: ${utente}`);
        return json({ ok: true, utente });
      }

      if (body.azione === "elimina_staff") {
        if (membro.user_id === ud.user.id) {
          return json({ errore: "Non puoi rimuovere il tuo stesso account" }, 400);
        }
        // I suoi pazienti passano a un collega (se indicato), altrimenti restano senza veterinario
        // di riferimento e le notifiche vanno ai responsabili
        let spostati = 0;
        const passaA = String(body.passa_a ?? "");
        if (passaA) {
          if (passaA === membro.user_id) return json({ errore: "Scegli un altro collega" }, 400);
          const { data: collega } = await admin.from("staff").select("user_id").eq("user_id", passaA).maybeSingle();
          if (!collega) return json({ errore: "Collega non trovato" }, 404);
          const { data: mossi, error: em } = await admin
            .from("animali").update({ veterinario_id: passaA }).eq("veterinario_id", membro.user_id).select("id");
          if (em) throw em;
          spostati = mossi?.length ?? 0;
        }
        await admin.from("staff").delete().eq("user_id", membro.user_id);
        const { error } = await admin.auth.admin.deleteUser(membro.user_id);
        if (error) {
          // Se non si può eliminare, l'account viene bloccato per sempre
          await admin.auth.admin.updateUserById(membro.user_id, { ban_duration: "876000h" });
        }
        let dove = "";
        if (spostati) {
          const { data: c } = await admin.from("staff").select("nome").eq("user_id", passaA).maybeSingle();
          dove = `, ${spostati} pazienti passati a ${c?.nome ?? "un collega"}`;
        }
        await registra(admin, ud.user.id, "Account del personale rimosso", `${membro.nome || ""}${dove}`);
        return json({ ok: true, spostati });
      }

      return json({ errore: "Azione sconosciuta" }, 400);
    }

    // ---------- Nuovo cliente ----------
    if (body.azione === "crea") {
      const nome = String(body.nome ?? "").trim();
      const telefono = String(body.telefono ?? "").trim() || null;
      if (!nome) return json({ errore: "Manca il nome del cliente" }, 400);

      const animale = String(body.animale ?? "").trim();
      const password = passwordCliente();
      let codice = "";
      let userId = "";
      for (let i = 0; i < 25 && !userId; i++) {
        codice = nuovoCodice(animale, nome);
        const { data, error } = await admin.auth.admin.createUser({
          email: emailDa(codice),
          password,
          email_confirm: true,
          user_metadata: { tipo: "cliente" },
        });
        if (data?.user) userId = data.user.id;
        else if (error && !/already|exists|registered/i.test(error.message)) throw error;
      }
      if (!userId) throw new Error("Non riesco a generare un codice libero, riprova");

      const { data: cliente, error } = await admin
        .from("clienti")
        .insert({ codice, nome, telefono, user_id: userId })
        .select("id, codice, nome, telefono")
        .single();
      if (error) {
        await admin.auth.admin.deleteUser(userId);
        throw error;
      }
      await registra(admin, ud.user.id, "Cliente creato", `${nome} (${codice})`);
      return json({ cliente, codice, password });
    }

    // Le altre azioni lavorano su un cliente esistente
    const { data: cliente } = await admin
      .from("clienti").select("id, codice, nome, telefono, user_id")
      .eq("id", body.cliente_id ?? "").maybeSingle();
    if (!cliente) return json({ errore: "Cliente non trovato" }, 404);

    // ---------- Nuova password ----------
    if (body.azione === "reset") {
      const password = passwordCliente();
      if (cliente.user_id) {
        const { error } = await admin.auth.admin.updateUserById(cliente.user_id, { password });
        if (error) throw error;
      } else {
        const { data, error } = await admin.auth.admin.createUser({
          email: emailDa(cliente.codice), password, email_confirm: true,
          user_metadata: { tipo: "cliente" },
        });
        if (error) throw error;
        await admin.from("clienti").update({ user_id: data.user.id }).eq("id", cliente.id);
      }
      await registra(admin, ud.user.id, "Nuova password al cliente", `${cliente.nome} (${cliente.codice})`);
      return json({ cliente, codice: cliente.codice, password });
    }

    // ---------- Elimina cliente, animali, foto, disegni e cartella ----------
    // Il responsabile elimina tutti; un veterinario solo i clienti i cui animali sono tutti suoi pazienti
    if (body.azione === "elimina") {
      const { data: animali } = await admin
        .from("animali").select("id, veterinario_id").eq("cliente_id", cliente.id);
      const tuttiSuoi = (animali ?? []).length > 0 && (animali ?? []).every((a) => a.veterinario_id === ud.user.id);
      if (staff.ruolo !== "responsabile" && !tuttiSuoi) {
        return json({ errore: "Puoi eliminare solo i clienti i cui animali sono tutti tuoi pazienti. Chiedi al responsabile." }, 403);
      }
      const ids = (animali ?? []).map((a) => a.id);
      if (ids.length) {
        const { data: foto } = await admin
          .from("foto").select("id, percorso").in("animale_id", ids);
        const percorsi = (foto ?? []).map((f) => f.percorso);
        // Disegni sulle foto (se l'aggiornamento 6 è installato)
        if (foto?.length) {
          const { data: dis } = await admin
            .from("disegni").select("percorso").in("foto_id", foto.map((f) => f.id));
          percorsi.push(...(dis ?? []).map((d) => d.percorso));
        }
        for (let i = 0; i < percorsi.length; i += 100) {
          await admin.storage.from("foto").remove(percorsi.slice(i, i + 100));
        }
        // File della cartella chirurgica (se l'aggiornamento 3 è installato)
        const { data: voci } = await admin
          .from("cartella_privata").select("percorsi").in("animale_id", ids);
        const privati = (voci ?? []).flatMap((v) => v.percorsi ?? []);
        for (let i = 0; i < privati.length; i += 100) {
          await admin.storage.from("cartella").remove(privati.slice(i, i + 100));
        }
      }
      const { data: nomiAnimali } = await admin.from("animali").select("nome").eq("cliente_id", cliente.id);
      const { error } = await admin.from("clienti").delete().eq("id", cliente.id);
      if (error) throw error;
      if (cliente.user_id) await admin.auth.admin.deleteUser(cliente.user_id);
      const elenco = (nomiAnimali ?? []).map((a) => a.nome).join(", ");
      await registra(admin, ud.user.id, "Cliente eliminato",
        `${cliente.nome} (${cliente.codice})${elenco ? `, con ${elenco}` : ""}`);
      return json({ ok: true });
    }

    return json({ errore: "Azione sconosciuta" }, 400);
  } catch (e) {
    return json({ errore: e instanceof Error ? e.message : String(e) }, 500);
  }
});
