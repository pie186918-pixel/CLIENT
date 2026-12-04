// =====================================================================
// VetGallery — Edge Function "notifiche"
// Dopo il caricamento di una foto avvisa chi deve saperlo:
//  - foto del proprietario → solo il veterinario di riferimento
//    (se non c'è, i responsabili)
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
    let destinatari: string[] = [];
    let titolo = "";
    let testo = "";

    if (foto.autore_ruolo === "proprietario") {
      if (animale?.veterinario_id) {
        destinatari = [animale.veterinario_id];
      } else {
        const { data: resp } = await admin.from("staff").select("user_id").eq("ruolo", "responsabile");
        destinatari = (resp ?? []).map((r) => r.user_id);
      }
      titolo = `Nuova foto di ${nomeAnimale}`;
      testo = `${animale?.clienti?.nome ?? "Il proprietario"} ha caricato ${parola}.`;
    } else {
      if (animale?.clienti?.user_id) destinatari = [animale.clienti.user_id];
      titolo = `Nuova foto di ${nomeAnimale}`;
      testo = `La clinica ha aggiunto ${parola}.`;
    }

    destinatari = destinatari.filter((id) => id && id !== ud.user.id);
    if (!destinatari.length) return json({ inviate: 0 });

    const { data: iscrizioni } = await admin
      .from("notifiche_push").select("id, iscrizione").in("user_id", destinatari);

    const payload = JSON.stringify({
      titolo,
      testo,
      percorso: `./#/animale/${foto.animale_id}`,
      tag: `animale-${foto.animale_id}`,
    });

    let inviate = 0;
    await Promise.all((iscrizioni ?? []).map(async (s) => {
      try {
        await webpush.sendNotification(s.iscrizione, payload, { TTL: 60 * 60 * 24 });
        inviate++;
      } catch (e) {
        // deno-lint-ignore no-explicit-any
        const codice = (e as any)?.statusCode;
        if (codice === 404 || codice === 410) {
          await admin.from("notifiche_push").delete().eq("id", s.id);
        } else {
          console.error("Invio non riuscito", codice, e);
        }
      }
    }));

    return json({ inviate });
  } catch (e) {
    return json({ errore: e instanceof Error ? e.message : String(e) }, 500);
  }
});
