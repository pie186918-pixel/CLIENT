// =====================================================================
// VetGallery — Edge Function "gestione-clienti"
// Crea i clienti con codice e password, rigenera la password, elimina.
// Solo gli account della clinica (tabella staff) possono usarla.
// Supabase > Edge Functions > Deploy a new function > Via Editor,
// nome: gestione-clienti, incolla questo file e premi Deploy.
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2";

// Deve essere uguale a EMAIL_DOMINIO in config.js
const EMAIL_DOMINIO = "clienti.vetgallery.app";

// Niente caratteri che si confondono (0/O, 1/I/L)
const ALFABETO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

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

function casuale(n: number): string {
  const limite = 256 - (256 % ALFABETO.length);
  let out = "";
  while (out.length < n) {
    for (const b of crypto.getRandomValues(new Uint8Array(n * 2))) {
      if (b < limite && out.length < n) out += ALFABETO[b % ALFABETO.length];
    }
  }
  return out;
}

const nuovoCodice = () => `${casuale(4)}-${casuale(4)}`;
const nuovaPassword = () => casuale(10);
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

    const { data: staff } = await admin
      .from("staff").select("user_id").eq("user_id", ud.user.id).maybeSingle();
    if (!staff) return json({ errore: "Solo la clinica può farlo" }, 403);

    const body = await req.json().catch(() => ({}));

    // ---------- Nuovo cliente ----------
    if (body.azione === "crea") {
      const nome = String(body.nome ?? "").trim();
      const telefono = String(body.telefono ?? "").trim() || null;
      if (!nome) return json({ errore: "Manca il nome del cliente" }, 400);

      const password = nuovaPassword();
      let codice = "";
      let userId = "";
      for (let i = 0; i < 5 && !userId; i++) {
        codice = nuovoCodice();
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
      return json({ cliente, codice, password });
    }

    // Le altre azioni lavorano su un cliente esistente
    const { data: cliente } = await admin
      .from("clienti").select("id, codice, nome, telefono, user_id")
      .eq("id", body.cliente_id ?? "").maybeSingle();
    if (!cliente) return json({ errore: "Cliente non trovato" }, 404);

    // ---------- Nuova password ----------
    if (body.azione === "reset") {
      const password = nuovaPassword();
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
      return json({ cliente, codice: cliente.codice, password });
    }

    // ---------- Elimina cliente, animali e foto ----------
    if (body.azione === "elimina") {
      const { data: animali } = await admin
        .from("animali").select("id").eq("cliente_id", cliente.id);
      const ids = (animali ?? []).map((a) => a.id);
      if (ids.length) {
        const { data: foto } = await admin
          .from("foto").select("percorso").in("animale_id", ids);
        const percorsi = (foto ?? []).map((f) => f.percorso);
        for (let i = 0; i < percorsi.length; i += 100) {
          await admin.storage.from("foto").remove(percorsi.slice(i, i + 100));
        }
      }
      const { error } = await admin.from("clienti").delete().eq("id", cliente.id);
      if (error) throw error;
      if (cliente.user_id) await admin.auth.admin.deleteUser(cliente.user_id);
      return json({ ok: true });
    }

    return json({ errore: "Azione sconosciuta" }, 400);
  } catch (e) {
    return json({ errore: e instanceof Error ? e.message : String(e) }, 500);
  }
});
