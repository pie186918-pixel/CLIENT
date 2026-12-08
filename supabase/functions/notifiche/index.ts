// =====================================================================
// VetGallery — Edge Function "notifiche"
// Dopo il caricamento di una foto avvisa chi deve saperlo:
//  - foto del proprietario → solo il veterinario di riferimento
//    (se è in ferie, il suo sostituto; se non c'è, i responsabili)
//  - foto della clinica    → il proprietario
// Richiede i Secrets VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY.
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const CONTATTO = "https://pie186918-pixel.github.io/CLIENT/";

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

// Lingua del cliente ("it" o "en"). Se la colonna non esiste ancora, italiano.
// deno-lint-ignore no-explicit-any
async function linguaDi(admin: any, userId: string): Promise<string> {
  try {
    const { data, error } = await admin.from("clienti").select("lingua").eq("user_id", userId).maybeSingle();
    return !error && data?.lingua === "en" ? "en" : "it";
  } catch {
    return "it";
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ errore: "Metodo non consentito" }, 405);

  try {
    const pub = Deno.env.get("VAPID_PUBLIC_KEY");
    const priv = Deno.env.get("VAPID_PRIVATE_KEY");
    if (!pub || !priv) return json({ errore: "Chiavi VAPID mancanti nei Secrets" }, 500);
    webpush.setVapidDetails(CONTATTO, pub, priv);

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );

    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: ud, error: ue } = await admin.auth.getUser(token);
    if (ue || !ud?.user) return json({ errore: "Accesso scaduto, rientra" }, 401);

    const body = await req.json().catch(() => ({}));
    const quante = Math.max(1, Math.min(50, Number(body.quante) || 1));

    let destinatari: string[] = [];
    let titolo = "";
    let testo = "";
    let percorso = "./";
    let tag = "prova";

    if (body.prova) {
      // Notifica di prova: solo ai dispositivi di chi la chiede
      destinatari = [ud.user.id];
      if ((await linguaDi(admin, ud.user.id)) === "en") {
        titolo = "Notification test";
        testo = "If you can see this message, notifications are working.";
      } else {
        titolo = "Prova notifiche";
        testo = "Se vedi questo messaggio, le notifiche funzionano.";
      }
    } else if (body.richiesta || body.commento) {
      // Solo la clinica chiede foto e scrive risposte
      const { data: io } = await admin.from("staff").select("user_id").eq("user_id", ud.user.id).maybeSingle();
      if (!io) return json({ errore: "Solo la clinica può farlo" }, 403);

      let animaleId = String(body.richiesta ?? "");
      let messaggio = "";
      if (body.commento) {
        const { data: c } = await admin
          .from("commenti").select("testo, foto_id, foto(animale_id)").eq("id", body.commento).maybeSingle();
        if (!c) return json({ errore: "Risposta non trovata" }, 404);
        // deno-lint-ignore no-explicit-any
        animaleId = (c as any).foto?.animale_id ?? "";
        messaggio = String(c.testo ?? "");
        tag = `commento-${c.foto_id}`;
      }
      const { data: an } = await admin
        .from("animali").select("id, nome, clienti(user_id)").eq("id", animaleId).maybeSingle();
      // deno-lint-ignore no-explicit-any
      const proprietario = (an as any)?.clienti?.user_id;
      if (!an || !proprietario) return json({ inviate: 0, destinatari: 0, dispositivi: 0, errori: [] });

      destinatari = [proprietario];
      percorso = `./#/animale/${an.id}`;
      const en = (await linguaDi(admin, proprietario)) === "en";
      const breve = messaggio.length > 120 ? messaggio.slice(0, 117) + "…" : messaggio;
      if (body.richiesta) {
        tag = `richiesta-${an.id}`;
        titolo = en ? `New photo needed for ${an.nome}` : `Serve una nuova foto di ${an.nome}`;
        testo = en ? "The clinic asks you to upload a new photo. Tap here to open the gallery."
          : "La clinica ti chiede di caricare una nuova foto. Tocca qui per aprire la galleria.";
      } else {
        titolo = en ? `Message from the clinic about ${an.nome}` : `Messaggio della clinica su ${an.nome}`;
        testo = breve;
      }
    } else {
      const { data: foto } = await admin
        .from("foto")
        .select("id, caricata_da, autore_ruolo, animale_id, animali(nome, veterinario_id, clienti(nome, user_id))")
        .eq("id", body.foto_id ?? "")
        .maybeSingle();
      // Solo chi ha caricato la foto può far partire l'avviso
      if (!foto || foto.caricata_da !== ud.user.id) return json({ errore: "Foto non trovata" }, 404);

      // deno-lint-ignore no-explicit-any
      const animale: any = foto.animali;
      const nomeAnimale = animale?.nome ?? "il paziente";
      const parola = quante === 1 ? "una foto" : `${quante} foto`;
      titolo = `Nuova foto di ${nomeAnimale}`;
      percorso = `./#/animale/${foto.animale_id}`;
      tag = `animale-${foto.animale_id}`;

      if (foto.autore_ruolo === "proprietario") {
        if (animale?.veterinario_id) {
          // Se il veterinario è in ferie l'avviso va al sostituto (aggiornamento 10)
          let vet = animale.veterinario_id;
          const { data: sv, error: es } = await admin
            .from("staff").select("sostituto_id, ferie_fino").eq("user_id", vet).maybeSingle();
          const oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
          if (!es && sv?.sostituto_id && (!sv.ferie_fino || sv.ferie_fino >= oggi)) vet = sv.sostituto_id;
          destinatari = [vet];
        } else {
          const { data: resp } = await admin.from("staff").select("user_id").eq("ruolo", "responsabile");
          destinatari = (resp ?? []).map((r) => r.user_id);
        }
        testo = `${animale?.clienti?.nome ?? "Il proprietario"} ha caricato ${parola}.`;
      } else {
        if (animale?.clienti?.user_id) destinatari = [animale.clienti.user_id];
        testo = `La clinica ha aggiunto ${parola}.`;
        // Al cliente nella sua lingua (se ha scelto l'inglese)
        if (animale?.clienti?.user_id && (await linguaDi(admin, animale.clienti.user_id)) === "en") {
          titolo = `New photo of ${animale?.nome ?? "your pet"}`;
          testo = `The clinic added ${quante === 1 ? "a photo" : `${quante} photos`}.`;
        }
      }
      destinatari = destinatari.filter((id) => id && id !== ud.user.id);
    }

    if (!destinatari.length) return json({ inviate: 0, destinatari: 0, dispositivi: 0, errori: [] });

    const { data: iscrizioni } = await admin
      .from("notifiche_push").select("id, iscrizione").in("user_id", destinatari);

    const payload = JSON.stringify({ titolo, testo, percorso, tag });

    let inviate = 0;
    const errori: string[] = [];
    await Promise.all((iscrizioni ?? []).map(async (s) => {
      try {
        // La libreria prepara e cifra il messaggio, l'invio lo fa fetch (più affidabile su Deno)
        const det = webpush.generateRequestDetails(s.iscrizione, payload, { TTL: 60 * 60 * 24 });
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(det.headers)) {
          if (k.toLowerCase() !== "content-length") headers[k] = String(v);
        }
        const r = await fetch(det.endpoint, { method: det.method, headers, body: det.body });
        if (r.ok) {
          inviate++;
        } else if (r.status === 404 || r.status === 410) {
          await admin.from("notifiche_push").delete().eq("id", s.id);
          errori.push(`iscrizione scaduta (${r.status})`);
        } else {
          const t = (await r.text()).slice(0, 200);
          errori.push(`${r.status} ${t}`);
          console.error("Invio non riuscito", r.status, t);
        }
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        errori.push(m);
        console.error("Invio non riuscito", m);
      }
    }));

    return json({ inviate, destinatari: destinatari.length, dispositivi: iscrizioni?.length ?? 0, errori });
  } catch (e) {
    return json({ errore: e instanceof Error ? e.message : String(e) }, 500);
  }
});
