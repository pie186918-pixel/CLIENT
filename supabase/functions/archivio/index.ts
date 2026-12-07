// =====================================================================
// Crochi — Edge Function "archivio"
// Foto e video nuovi stanno su Backblaze B2 (10 GB gratis, nessuna carta).
// Questa funzione controlla chi può fare cosa e parla con Backblaze:
//   carica  -> salva un file (galleria: personale o proprietario dell'animale;
//              cartella chirurgica: solo personale)
//   link    -> link temporanei (1 ora) per vedere foto e video
//   elimina -> cancella file che non sono più nel database
//   spazio  -> quanto spazio è usato su Backblaze (solo personale)
// Secrets necessari: B2_KEY_ID, B2_APP_KEY, B2_BUCKET, B2_ENDPOINT, B2_REGION
// "Verify JWT" va tenuto spento: il controllo dell'accesso lo fa la funzione.
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2";
import { AwsClient } from "npm:aws4fetch@1.0.20";

const MAX_BYTE = 50 * 1024 * 1024; // 50 MB per file
const DURATA_LINK = 3600;          // secondi
const TIPI: Record<string, string> = {
  "image/jpeg": "jpg",
  "video/mp4": "mp4",
  "video/webm": "webm",
};
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
// I file su Backblaze si riconoscono dal percorso: b2/<foto|cartella>/<id animale>/<id>.<jpg|mp4|webm>
const PERCORSO = new RegExp(`^b2/(foto|cartella)/(${UUID})/${UUID}\\.(jpg|mp4|webm)$`);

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

// ---------- Backblaze ----------
const ENDPOINT = (Deno.env.get("B2_ENDPOINT") ?? "").replace(/\/+$/, "");
const BUCKET_B2 = Deno.env.get("B2_BUCKET") ?? "";
const b2 = new AwsClient({
  accessKeyId: Deno.env.get("B2_KEY_ID") ?? "",
  secretAccessKey: Deno.env.get("B2_APP_KEY") ?? "",
  region: Deno.env.get("B2_REGION") ?? "eu-central-003",
  service: "s3",
});
// Indirizzo "path-style": funziona anche con nomi di bucket che finiscono con il trattino
const urlB2 = (chiave = "") => `${ENDPOINT}/${BUCKET_B2}${chiave ? "/" + chiave : ""}`;
const chiaveDi = (percorso: string) => percorso.replace(/^b2\//, "");

async function erroreB2(r: Response, cosa: string) {
  const testo = await r.text().catch(() => "");
  const codice = testo.match(/<Code>([^<]+)<\/Code>/)?.[1] ?? "";
  const dettaglio = testo.match(/<Message>([^<]+)<\/Message>/)?.[1] ?? "";
  console.error(`Backblaze ${cosa}: ${r.status} ${codice} ${dettaglio}`);
  if (r.status === 403 && /cap|limit/i.test(dettaglio + codice)) {
    return new Error("Backblaze ha raggiunto il limite gratuito di oggi: riprova domani");
  }
  if (r.status === 403 || r.status === 401) {
    return new Error("Backblaze rifiuta l'accesso: controlla B2_KEY_ID e B2_APP_KEY nei Secrets");
  }
  if (r.status === 404 && /bucket/i.test(codice + dettaglio)) {
    return new Error("Backblaze non trova il bucket: controlla B2_BUCKET nei Secrets");
  }
  return new Error(`Backblaze (${cosa}): errore ${r.status}${codice ? " " + codice : ""}`);
}

async function linkFirmato(percorso: string): Promise<string> {
  const u = new URL(urlB2(chiaveDi(percorso)));
  u.searchParams.set("X-Amz-Expires", String(DURATA_LINK));
  const firmata = await b2.sign(u.toString(), { method: "GET", aws: { signQuery: true } });
  return firmata.url;
}

async function eliminaB2(percorso: string) {
  const r = await b2.fetch(urlB2(chiaveDi(percorso)), { method: "DELETE" });
  if (!r.ok && r.status !== 404) throw await erroreB2(r, "eliminazione");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ errore: "Metodo non consentito" }, 405);

  try {
    if (!ENDPOINT || !BUCKET_B2 || !Deno.env.get("B2_KEY_ID") || !Deno.env.get("B2_APP_KEY")) {
      return json({ errore: "Mancano i Secrets di Backblaze (B2_KEY_ID, B2_APP_KEY, B2_BUCKET, B2_ENDPOINT)" }, 500);
    }

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );

    // Chi sta chiamando?
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: ud, error: ue } = await admin.auth.getUser(token);
    if (ue || !ud?.user) return json({ errore: "Accesso scaduto, rientra" }, 401);
    const uid = ud.user.id;

    let personaleCache: boolean | null = null;
    const ePersonale = async () => {
      if (personaleCache === null) {
        const { data } = await admin.from("staff").select("user_id").eq("user_id", uid).maybeSingle();
        personaleCache = !!data;
      }
      return personaleCache;
    };
    // Gli animali (tra quelli chiesti) che questa persona può vedere
    const animaliVisibili = async (ids: string[]): Promise<Set<string>> => {
      if (!ids.length) return new Set();
      if (await ePersonale()) return new Set(ids);
      const { data: io } = await admin.from("clienti").select("id").eq("user_id", uid).maybeSingle();
      if (!io) return new Set();
      const { data } = await admin.from("animali").select("id").in("id", ids).eq("cliente_id", io.id);
      return new Set((data ?? []).map((a) => a.id));
    };

    const tipoRichiesta = req.headers.get("content-type") ?? "";

    // ---------- Caricamento (arriva come modulo con il file) ----------
    if (tipoRichiesta.includes("multipart/form-data")) {
      const modulo = await req.formData();
      if (modulo.get("azione") !== "carica") return json({ errore: "Azione sconosciuta" }, 400);
      const spazio = String(modulo.get("spazio") ?? "");
      const animale = String(modulo.get("animale") ?? "").toLowerCase();
      const file = modulo.get("file");
      if (spazio !== "foto" && spazio !== "cartella") return json({ errore: "Spazio non valido" }, 400);
      if (!new RegExp(`^${UUID}$`).test(animale)) return json({ errore: "Animale non valido" }, 400);
      if (!(file instanceof File) || !file.size) return json({ errore: "File mancante" }, 400);
      if (file.size > MAX_BYTE) return json({ errore: "File troppo grande (massimo 50 MB)" }, 413);
      const tipo = (file.type || "").split(";")[0];
      const estensione = TIPI[tipo];
      if (!estensione) return json({ errore: "Tipo di file non permesso" }, 415);

      if (spazio === "cartella") {
        if (!(await ePersonale())) return json({ errore: "Solo il personale della clinica" }, 403);
        const { data: an } = await admin.from("animali").select("id").eq("id", animale).maybeSingle();
        if (!an) return json({ errore: "Animale non trovato" }, 404);
      } else {
        const visibili = await animaliVisibili([animale]);
        if (!visibili.has(animale)) return json({ errore: "Non puoi caricare foto per questo animale" }, 403);
        if (await ePersonale()) {
          const { data: an } = await admin.from("animali").select("id").eq("id", animale).maybeSingle();
          if (!an) return json({ errore: "Animale non trovato" }, 404);
        }
      }

      const percorso = `b2/${spazio}/${animale}/${crypto.randomUUID()}.${estensione}`;
      const r = await b2.fetch(urlB2(chiaveDi(percorso)), {
        method: "PUT",
        body: new Uint8Array(await file.arrayBuffer()),
        headers: { "Content-Type": tipo },
      });
      if (!r.ok) throw await erroreB2(r, "caricamento");
      return json({ ok: true, percorso });
    }

    const body = await req.json().catch(() => ({}));
    const percorsi: string[] = Array.isArray(body.percorsi)
      ? [...new Set(body.percorsi.map((p: unknown) => String(p)))].slice(0, 500) as string[]
      : [];
    const validi = percorsi.filter((p) => PERCORSO.test(p));

    // ---------- Link temporanei per vedere foto e video ----------
    if (body.azione === "link") {
      const animali = [...new Set(validi.filter((p) => p.startsWith("b2/foto/")).map((p) => p.match(PERCORSO)![2]))];
      const visibili = await animaliVisibili(animali);
      const personale = await ePersonale();
      const url: Record<string, string> = {};
      for (const p of validi) {
        const [, spazio, animale] = p.match(PERCORSO)!;
        const permesso = spazio === "cartella" ? personale : visibili.has(animale);
        if (permesso) url[p] = await linkFirmato(p);
      }
      return json({ ok: true, url });
    }

    // ---------- Elimina i file che non sono più nel database ----------
    // Il sito prima cancella la riga (lì decidono i permessi del database), poi chiede di togliere il file.
    // Un file ancora usato da una foto o da una voce della cartella non si tocca.
    if (body.azione === "elimina") {
      if (!validi.length) return json({ ok: true, eliminati: 0 });
      const usati = new Set<string>();
      const galleria = validi.filter((p) => p.startsWith("b2/foto/"));
      const cartella = validi.filter((p) => p.startsWith("b2/cartella/"));
      if (galleria.length) {
        const { data, error } = await admin.from("foto").select("percorso").in("percorso", galleria);
        if (error) throw error;
        (data ?? []).forEach((f) => usati.add(f.percorso));
      }
      if (cartella.length) {
        const { data, error } = await admin.from("cartella_privata").select("percorsi").overlaps("percorsi", cartella);
        if (error) throw error;
        (data ?? []).forEach((v) => (v.percorsi ?? []).forEach((p: string) => usati.add(p)));
      }
      let eliminati = 0;
      for (const p of validi) {
        if (usati.has(p)) continue;
        await eliminaB2(p);
        eliminati++;
      }
      return json({ ok: true, eliminati });
    }

    // ---------- Spazio usato su Backblaze (riquadro in Gestione) ----------
    if (body.azione === "spazio") {
      if (!(await ePersonale())) return json({ errore: "Solo il personale della clinica" }, 403);
      const somma = { byte_foto: 0, numero_foto: 0, byte_cartella: 0, numero_cartella: 0 };
      let continua = "";
      for (let giri = 0; giri < 50; giri++) {
        const u = new URL(urlB2());
        u.searchParams.set("list-type", "2");
        u.searchParams.set("max-keys", "1000");
        if (continua) u.searchParams.set("continuation-token", continua);
        const r = await b2.fetch(u.toString(), { method: "GET" });
        if (!r.ok) throw await erroreB2(r, "spazio");
        const xml = await r.text();
        for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          const chiave = m[1].match(/<Key>([^<]*)<\/Key>/)?.[1] ?? "";
          const byte = Number(m[1].match(/<Size>(\d+)<\/Size>/)?.[1] ?? 0);
          if (chiave.startsWith("cartella/")) { somma.byte_cartella += byte; somma.numero_cartella++; }
          else { somma.byte_foto += byte; somma.numero_foto++; }
        }
        continua = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1] ?? "";
        if (!/<IsTruncated>true<\/IsTruncated>/.test(xml) || !continua) break;
      }
      return json({ ok: true, ...somma });
    }

    return json({ errore: "Azione sconosciuta" }, 400);
  } catch (err) {
    console.error(err);
    return json({ errore: (err as Error).message ?? "Errore" }, 500);
  }
});
