// Versione fissa della libreria: un aggiornamento esterno non può rompere il sito da solo.
// Per aggiornarla, cambiare il numero e provare tutto prima di pubblicare.
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm";
import { testoPrivacy } from "./privacy.js";
import { testoComeSiUsa } from "./comesiusa.js?v=27";
import {
  SUPABASE_URL, SUPABASE_ANON_KEY, NOME_CLINICA, EMAIL_DOMINIO,
  FUNZIONE_GESTIONE, FUNZIONE_NOTIFICHE, FUNZIONE_ARCHIVIO, VAPID_PUBLIC_KEY,
} from "./config.js";

const app = document.getElementById("app");
const configurato = /^https:\/\//.test(SUPABASE_URL) && !SUPABASE_ANON_KEY.includes("INSERISCI");
const sb = configurato ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
const BUCKET = "foto";
const BUCKET_CARTELLA = "cartella"; // cartella chirurgica: solo personale

// Il personale entra con un nome utente (es. mario.rossi). Dietro c'è un'email interna mai usata.
// Gli account vecchi con un'email vera continuano a funzionare.
const STAFF_DOMINIO = EMAIL_DOMINIO.replace(/^clienti\./, "staff.");
const nomeUtente = (email) => String(email || "")
  .replace(new RegExp(`@(${STAFF_DOMINIO}|${EMAIL_DOMINIO})$`.replace(/\./g, "\\.")), "");
const haNomeUtente = (email) => String(email || "").endsWith("@" + STAFF_DOMINIO)
  || String(email || "").endsWith("@" + EMAIL_DOMINIO);
// "Dott.ssa Maria Rossi" -> "maria.rossi"
const proponiUtente = (nome) => String(nome || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/\b(dott\.ssa|dr\.ssa|dottoressa|dottore|dott|dr|prof)(\.|\b)/g, " ")
  .replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean).join(".");

const stato = { utente: null, ruolo: null, cliente: null, nome: "", msgLogin: "" };

// ---------------------------------------------------------------- utilità
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function oggi() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}
// ---------------------------------------------------------------- lingua
// La parte dei clienti è in italiano o inglese; l'area clinica resta sempre in italiano.
// Ordine di scelta: pulsante IT/EN sul telefono > lingua impostata dalla clinica > lingua del telefono.
function linguaSalvata() {
  try { const l = localStorage.getItem("lingua"); if (l === "it" || l === "en") return l; } catch { /* niente */ }
  return null;
}
function linguaUtente() {
  return linguaSalvata()
    || (stato.cliente?.lingua === "en" || stato.cliente?.lingua === "it" ? stato.cliente.lingua : null)
    || (/^it\b/i.test(navigator.language || "it") ? "it" : "en");
}
const L = () => (stato.ruolo === "clinica" ? "it" : linguaUtente());
const tr = (it, en) => (L() === "en" ? en : it);
const SPECIE_EN = { cane: "Dog", gatto: "Cat", coniglio: "Rabbit", uccello: "Bird", cavallo: "Horse", altro: "Other" };
const specie = (s) => (L() === "en" && s ? SPECIE_EN[s.toLowerCase()] || s : s);

function pulsanteLingua() {
  if (stato.ruolo === "clinica") return "";
  const altra = L() === "en" ? "it" : "en";
  return `<button class="btn piccolo lingua" id="b-lingua" data-lingua="${altra}"
    aria-label="${altra === "en" ? "Switch to English" : "Passa all'italiano"}">${altra === "en" ? "EN" : "IT"}</button>`;
}
function collegaLingua() {
  const b = $("#b-lingua");
  if (!b) return;
  b.onclick = async () => {
    const l = b.dataset.lingua;
    try { localStorage.setItem("lingua", l); } catch { /* niente */ }
    document.documentElement.lang = l;
    if (stato.ruolo === "cliente") {
      stato.cliente.lingua = l;
      sb.rpc("imposta_lingua", { nuova: l }).then(() => {}, () => {}); // così anche le notifiche arrivano in quella lingua
    }
    router();
  };
}

const fmtData = (s) => new Date(s + "T12:00:00")
  .toLocaleDateString(L() === "en" ? "en-GB" : "it-IT", { day: "numeric", month: "long", year: "numeric" });
// Data e ora corte per il timbro sulle foto: "8 dic 2026 · 10:53"
const fmtBreve = (s) => new Date(s + "T12:00:00")
  .toLocaleDateString(L() === "en" ? "en-GB" : "it-IT", { day: "numeric", month: "short", year: "numeric" });
const fmtOra = (iso) => new Date(iso)
  .toLocaleTimeString(L() === "en" ? "en-GB" : "it-IT", { hour: "2-digit", minute: "2-digit" });
const timbro = (f) => `<span class="timbro" aria-hidden="true">${fmtBreve(f.data_foto)}${f.scattata_il ? " · " + fmtOra(f.scattata_il) : ""}</span>`;
const dataLocale = (d) => {
  const x = new Date(d);
  x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
  return x.toISOString().slice(0, 10);
};
// Ferie (aggiornamento 10): un veterinario è in ferie se ha un sostituto e la data di fine non è passata
const inFerie = (s) => !!(s?.sostituto_id && (!s.ferie_fino || s.ferie_fino >= oggi()));
// I pazienti che seguo io: i miei e quelli di chi sto sostituendo
const seguoIo = (vetId) => !!vetId && (vetId === stato.utente?.id || (stato.sostituisco || []).some((s) => s.user_id === vetId));
const giorniTra = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 86400000);
// Iniziale del nome nel cerchio azzurro (al posto delle emoji degli animali)
const iniziale = (nome) => esc((String(nome || "").trim().match(/\p{L}|\d/u) || ["?"])[0].toUpperCase());

// Icone disegnate (al posto delle emoji): tratto sottile, prendono il colore del testo
const ICONE = {
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3"/>',
  immagine: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
  telefono: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M12 7v7M9 11l3 3 3-3"/>',
  attrezzi: '<path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L3 18l3 3 6.2-6.2a4 4 0 0 0 5.3-5.3l-2.5 2.5-2.5-.5-.5-2.5z"/>',
  occhio: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  stetoscopio: '<path d="M5 3v5a5 5 0 0 0 10 0V3"/><path d="M10 13v2a4.5 4.5 0 0 0 9 0v-2"/><circle cx="19" cy="11" r="2"/>',
  stella: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  persona: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  calendario: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  righello: '<rect x="2" y="8" width="20" height="8" rx="1.5"/><path d="M6 8v3M10 8v4M14 8v3M18 8v4"/>',
  matita: '<path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M14 6l4 4"/>',
  fumetto: '<path d="M4 5h16v11H9l-5 4z"/>',
  lucchetto: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  sole: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  luna: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  allerta: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
  grafico: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  registro: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  dormiente: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  auto: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
};
const ic = (nome) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONE[nome] || ""}</svg>`;

// ---------------------------------------------------------------- aspetto (chiaro/scuro, testo grande)
const scuroTelefono = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;
function leggi(chiave, base) { try { return localStorage.getItem(chiave) || base; } catch { return base; } }
function applicaAspetto() {
  const tema = leggi("tema", "auto");
  const r = document.documentElement;
  r.classList.toggle("scuro", tema === "scuro" || (tema === "auto" && !!scuroTelefono?.matches));
  r.classList.toggle("grande", leggi("testo", "normale") === "grande");
}
scuroTelefono?.addEventListener?.("change", applicaAspetto);
applicaAspetto();

// Il codice si può scrivere minuscolo, con o senza trattino.
// Nuovi codici: FIDO-482. Vecchi: K7M4-Q2XP. Senza trattino si provano entrambe le forme.
function codiciPossibili(s) {
  const grezzo = String(s).toUpperCase().replace(/\s/g, "");
  if (/^[A-Z0-9]+-[A-Z0-9]+$/.test(grezzo)) return [grezzo];
  const c = grezzo.replace(/[^A-Z0-9]/g, "");
  const out = [];
  const m = c.match(/^([A-Z]+)(\d{3})$/);
  if (m) out.push(`${m[1]}-${m[2]}`);
  if (c.length === 8) out.push(`${c.slice(0, 4)}-${c.slice(4)}`);
  out.push(c); // nome utente scelto dal cliente, scritto senza trattini
  // "mario r" -> MARIO-R (spazio al posto del trattino)
  const conSpazi = String(s).trim().toUpperCase().replace(/[^A-Z0-9\s-]/g, "").replace(/[\s-]+/g, "-");
  if (/^[A-Z0-9]+(-[A-Z0-9]+)+$/.test(conSpazi)) out.unshift(conSpazi);
  return [...new Set(out)];
}

let timerToast;
function toast(msg, errore = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "visibile" + (errore ? " errore" : "");
  clearTimeout(timerToast);
  timerToast = setTimeout(() => (t.className = ""), 3200);
}

function mostra(html) {
  document.documentElement.lang = L();
  app.innerHTML = html;
  collegaLingua();
  const esci = $("#b-esci");
  if (esci) esci.onclick = esciOra;
  collegaInstalla();
  const bpr = $("#b-privacy");
  if (bpr) bpr.onclick = () => mostraPrivacy(false);
  const bgu = $("#b-guida");
  if (bgu) bgu.onclick = mostraComeSiUsa;
  const ba = $("#b-account");
  if (ba) ba.onclick = dialogPassword;
  const bn = $("#b-notifiche");
  if (bn) bn.onclick = attivaNotifiche;
  const bp = $("#b-prova-notifiche");
  if (bp) bp.onclick = provaNotifiche;
  const xn = $("#x-notifiche");
  if (xn) xn.onclick = () => {
    try { localStorage.setItem("notifiche-nascoste", "1"); } catch { /* niente */ }
    $("#card-notifiche")?.remove();
  };
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- notifiche
const pushSupportato = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

function chiaveBytes(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

// ---------------------------------------------------------------- installazione
const isAndroid = () => /android/i.test(navigator.userAgent);
let promptInstalla = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  promptInstalla = e;
  aggiornaCardInstalla();
});
window.addEventListener("appinstalled", () => { promptInstalla = null; $("#card-installa")?.remove(); });

function cardInstalla() {
  if (standalone() || (!isAndroid() && !isIOS())) return "";
  try { if (sessionStorage.getItem("installa-nascosta") === "1") return ""; } catch { /* niente */ }
  return `<div class="card installa" id="card-installa">
    <button class="chiudi" id="x-installa" aria-label="${tr("Nascondi", "Hide")}">×</button>
    <strong>${ic("telefono")} ${tr("Installa la Galleria", "Install the Gallery")}</strong>
    <div id="corpo-installa">${corpoInstalla()}</div></div>`;
}

function corpoInstalla() {
  if (isIOS()) {
    return `<ol class="passi">
      <li>${tr("Apri questa pagina in <b>Safari</b>", "Open this page in <b>Safari</b>")}</li>
      <li>${tr("Tocca <b>Condividi</b>", "Tap <b>Share</b>")} <span aria-hidden="true">⬆️</span></li>
      <li>${tr("Scegli <b>Aggiungi alla schermata Home</b>", "Choose <b>Add to Home Screen</b>")}</li>
      <li>${tr("Apri la Galleria dall'icona", "Open the Gallery from the new icon")}</li></ol>`;
  }
  if (promptInstalla) {
    return `<p class="tenue piccolo-t">${tr("Avrai l'icona sul telefono e riceverai le notifiche.", "You'll get an icon on your phone and receive notifications.")}</p>
      <button class="btn primario piccolo" id="b-installa">${tr("Installa", "Install")}</button>`;
  }
  const intent = `intent://${location.host}${location.pathname}#Intent;scheme=https;package=com.android.chrome;end`;
  return `<ol class="passi">
      <li>${tr("Apri in Chrome:", "Open in Chrome:")} <a class="btn piccolo" href="${intent}">${tr("Apri in Chrome", "Open in Chrome")}</a></li>
      <li>${tr("Tocca <b>⋮</b> in alto a destra", "Tap <b>⋮</b> at the top right")}</li>
      <li>${tr("Scegli <b>Installa app</b> (o <b>Aggiungi a schermata Home</b>)", "Choose <b>Install app</b> (or <b>Add to Home screen</b>)")}</li></ol>`;
}

function aggiornaCardInstalla() {
  const c = $("#corpo-installa");
  if (c) { c.innerHTML = corpoInstalla(); collegaInstalla(); }
}

function collegaInstalla() {
  const bi = $("#b-installa");
  if (bi) bi.onclick = async () => {
    if (!promptInstalla) return;
    promptInstalla.prompt();
    const { outcome } = await promptInstalla.userChoice;
    promptInstalla = null;
    if (outcome === "accepted") $("#card-installa")?.remove();
    else aggiornaCardInstalla();
  };
  const xi = $("#x-installa");
  if (xi) xi.onclick = () => {
    try { sessionStorage.setItem("installa-nascosta", "1"); } catch { /* niente */ }
    $("#card-installa")?.remove();
  };
}

function cardNotifiche() {
  let nascosta = false;
  try { nascosta = localStorage.getItem("notifiche-nascoste") === "1"; } catch { /* niente */ }
  if (nascosta) return "";
  if (pushSupportato() && Notification.permission === "granted") {
    return `<div class="card" id="card-notifiche" style="display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;padding:.7rem 1rem">
      <span style="flex:1">${tr("Notifiche attive su questo dispositivo", "Notifications are on for this device")}</span>
      <button class="btn piccolo" id="b-prova-notifiche">${tr("Prova", "Test")}</button>
      <button class="chiudi" id="x-notifiche" aria-label="${tr("Nascondi", "Hide")}">×</button></div>`;
  }
  if (pushSupportato() && Notification.permission === "denied") return "";
  const chi = stato.ruolo === "clinica" ? "un proprietario carica una foto di un tuo paziente"
    : tr("la clinica aggiunge una foto", "the clinic adds a photo");
  let corpo;
  if (isIOS() && !standalone()) {
    return ""; // su iPhone prima va installata: lo spiega il riquadro "Installa"
  } else if (!pushSupportato()) {
    return "";
  } else {
    corpo = `<button class="btn primario piccolo" id="b-notifiche" style="margin-top:.6rem">${tr("Attiva notifiche", "Turn on notifications")}</button>`;
  }
  return `<div class="card" id="card-notifiche" style="position:relative">
    <button class="chiudi" id="x-notifiche" aria-label="${tr("Nascondi", "Hide")}" style="position:absolute;top:6px;right:6px">×</button>
    <strong>${tr("Ricevi un avviso", "Get notified")}</strong>
    <p class="tenue piccolo-t" style="margin:.2rem 2rem 0 0">${tr("Ti arriva una notifica sul telefono quando", "You'll get a notification on your phone when")} ${chi}.</p>
    ${corpo}</div>`;
}

async function registraSW() {
  if (!pushSupportato()) return null;
  try { return await navigator.serviceWorker.register("sw.js"); } catch { return null; }
}

async function salvaIscrizione(reg) {
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chiaveBytes(VAPID_PUBLIC_KEY) });
  }
  const { error } = await sb.from("notifiche_push").upsert(
    { user_id: stato.utente.id, endpoint: sub.endpoint, iscrizione: sub.toJSON() },
    { onConflict: "user_id,endpoint" },
  );
  if (error) throw error;
}

async function attivaNotifiche(e) {
  const btn = e?.target;
  if (btn) btn.disabled = true;
  try {
    const reg = await registraSW();
    if (!reg) throw new Error(tr("Questo browser non supporta le notifiche", "This browser doesn't support notifications"));
    const permesso = await Notification.requestPermission();
    if (permesso !== "granted") throw new Error(tr("Notifiche non consentite. Puoi attivarle dalle impostazioni del browser.",
      "Notifications are blocked. You can allow them in your browser settings."));
    await navigator.serviceWorker.ready;
    await salvaIscrizione(reg);
    $("#card-notifiche")?.remove();
    toast(tr("Notifiche attivate", "Notifications turned on"));
  } catch (err) {
    toast(err.message, true);
    if (btn) btn.disabled = false;
  }
}

// Se le notifiche erano già attive, ricollega questo telefono all'account
async function sincronizzaIscrizione() {
  if (!pushSupportato() || Notification.permission !== "granted") return;
  try {
    const reg = await registraSW();
    if (reg) { await navigator.serviceWorker.ready; await salvaIscrizione(reg); }
  } catch { /* niente */ }
}

// All'uscita questo telefono smette di ricevere gli avvisi dell'account
// Uscita: immediata. Si esce subito da questo telefono; la pulizia (togliere l'iscrizione alle
// notifiche e chiudere la sessione su Supabase) continua in sottofondo, con un limite di tempo.
const entro = (promessa, ms) => Promise.race([promessa, new Promise((r) => setTimeout(r, ms))]);
const togliAccessoSalvato = () => {
  try {
    for (const k of Object.keys(localStorage)) if (/^sb-.*-auth-token/.test(k)) localStorage.removeItem(k);
  } catch { /* niente */ }
};
function esciOra() {
  const uscito = stato.utente?.id;
  togliAccessoSalvato(); // se si ricarica la pagina, si riparte dall'accesso
  Object.assign(stato, { utente: null, ruolo: null, cliente: null, nome: "", responsabile: false, io: null, sostituisco: [], urgenzeViste: false });
  if (location.hash && location.hash !== "#/") history.replaceState(null, "", location.pathname + location.search);
  router();
  (async () => {
    await entro(togliIscrizione(), 5000).catch(() => {});
    // Se nel frattempo qualcuno è rientrato, non si tocca la nuova sessione
    if (stato.utente && stato.utente.id !== uscito) return;
    await entro(sb.auth.signOut({ scope: "local" }), 5000).catch(() => {});
    if (!stato.utente) togliAccessoSalvato();
  })();
}

async function togliIscrizione() {
  if (!pushSupportato()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await sb.from("notifiche_push").delete().eq("endpoint", sub.endpoint);
      await sub.unsubscribe();
    }
  } catch { /* niente */ }
}

// Due prove: 1) il telefono sa mostrare una notifica? 2) arriva quella spedita da Supabase?
async function provaNotifiche(e) {
  const btn = e.target;
  btn.disabled = true;
  try {
    const reg = await registraSW();
    await navigator.serviceWorker.ready;
    await reg.showNotification(tr("Prova 1 di 2", "Test 1 of 2"), {
      body: tr("Questa notifica è creata dal telefono stesso.", "This notification is created by the phone itself."),
      icon: "icona-192.png", tag: "prova-locale",
    });
    await salvaIscrizione(reg);
    const { data, error } = await sb.functions.invoke(FUNZIONE_NOTIFICHE, { body: { prova: true } });
    if (error) {
      let msg = error.message;
      try { msg = (await error.context.json()).errore || msg; } catch { /* niente */ }
      throw new Error(msg);
    }
    if (data?.inviate > 0) {
      toast(tr(`Prova 2 spedita a ${data.inviate} dispositiv${data.inviate === 1 ? "o" : "i"}: deve arrivare tra pochi secondi`,
        "Test 2 sent: it should arrive in a few seconds"));
    } else if (data?.errori?.length) {
      toast(tr("Prova 2 non consegnata: ", "Test 2 not delivered: ") + data.errori[0], true);
    } else if (data && !("destinatari" in data)) {
      toast("La funzione notifiche su Supabase va aggiornata", true);
    } else {
      toast(tr("Nessun dispositivo iscritto per questo account", "No device is registered for this account"), true);
    }
  } catch (err) {
    toast(tr("Prova non riuscita: ", "Test failed: ") + err.message, true);
  }
  btn.disabled = false;
}

async function avvisa(fotoId, quante) {
  try {
    const { data, error } = await sb.functions.invoke(FUNZIONE_NOTIFICHE, { body: { foto_id: fotoId, quante } });
    if (error) {
      let msg = error.message;
      try { msg = (await error.context.json()).errore || msg; } catch { /* niente */ }
      if (stato.ruolo === "clinica") toast("Avviso non inviato: " + msg, true);
    } else if (data?.inviate > 0) {
      toast(stato.ruolo === "clinica"
        ? (data.inviate === 1 ? "Avviso inviato" : `Avviso inviato a ${data.inviate} dispositivi`)
        : tr("La clinica è stata avvisata", "The clinic has been notified"));
    } else if (stato.ruolo !== "clinica") {
      // il cliente non deve preoccuparsi se il veterinario non ha le notifiche attive
    } else if (data?.errori?.length) {
      toast("Avviso non consegnato: " + data.errori[0], true);
    } else if (data && "destinatari" in data) {
      toast(data.destinatari === 0
        ? "Nessun destinatario per questo animale"
        : "Il destinatario non ha notifiche attive", true);
    } else {
      toast("Nessun dispositivo da avvisare", true);
    }
  } catch (err) {
    if (stato.ruolo === "clinica") toast("Avviso non inviato: " + err.message, true);
  }
}

// Elenco dei veterinari (per il menu "Veterinario di riferimento")
let cacheStaff = null;
async function elencoStaff() {
  if (cacheStaff) return cacheStaff;
  let { data, error } = await sb.from("staff").select("user_id, nome, sostituto_id, ferie_fino").order("nome");
  if (error) ({ data } = await sb.from("staff").select("user_id, nome").order("nome"));
  cacheStaff = data || [];
  return cacheStaff;
}
function opzioniVeterinari(staff, scelto) {
  return `<option value="">— Nessuno —</option>` + staff.map((s) =>
    `<option value="${s.user_id}" ${s.user_id === scelto ? "selected" : ""}>${esc(s.nome || "Senza nome")}${s.user_id === stato.utente.id ? " (tu)" : ""}</option>`).join("");
}

// ---------------------------------------------------------------- ferie e sostituto
const manca10 = (m) => /imposta_ferie|sostituto_id|ferie_fino|schema cache|PGRST20/i.test(m || "");
const MSG_AGG10 = "Va eseguito supabase/aggiornamento-10-sostituto-ora.sql su Supabase.";
const nomeDi = (staff, uid) => staff.find((x) => x.user_id === uid)?.nome || "un collega";

// Avvisi in cima alla lista clienti: sono in ferie / sto sostituendo qualcuno
function cardFerie(staff) {
  const righe = [];
  if (inFerie(stato.io)) {
    righe.push(`<div class="riga-strumento"><div><strong>${ic("calendario")} Sei in ferie${stato.io.ferie_fino ? ` fino al ${fmtData(stato.io.ferie_fino)}` : ""}</strong>
      <p class="tenue piccolo-t" style="margin:.2rem 0 0">Ti sostituisce ${esc(nomeDi(staff, stato.io.sostituto_id))}: riceve gli avvisi dei tuoi pazienti.</p></div>
      <button class="btn piccolo" id="b-ferie-mie">Cambia</button></div>`);
  }
  for (const s of stato.sostituisco || []) {
    righe.push(`<div class="riga-strumento"><div><strong>${ic("stetoscopio")} Sostituisci ${esc(s.nome || "un collega")}${s.ferie_fino ? ` fino al ${fmtData(s.ferie_fino)}` : ""}</strong>
      <p class="tenue piccolo-t" style="margin:.2rem 0 0">Ricevi gli avvisi dei suoi pazienti e li trovi in “Solo i miei pazienti”.</p></div></div>`);
  }
  return righe.length ? `<div class="card ferie">${righe.join("")}</div>` : "";
}

// Imposta o toglie le ferie di un veterinario (sé stessi, o chiunque per il responsabile)
async function dialogFerie(vet, dopo = () => router()) {
  cacheStaff = null;
  const staff = await elencoStaff();
  const s = staff.find((x) => x.user_id === vet) || {};
  if (!("sostituto_id" in s)) { toast(MSG_AGG10, true); return; }
  const io = vet === stato.utente.id;
  const attive = inFerie(s);
  // Chi è in ferie non può fare da sostituto
  const colleghi = staff.filter((x) => x.user_id !== vet && !inFerie(x));
  // Colleghi che questo veterinario sta sostituendo: prima di partire va scelto chi li segue al posto suo
  const sostituiti = staff.filter((x) => x.sostituto_id === vet && inFerie(x));
  const candidati = (x) => staff.filter((y) => y.user_id !== vet && y.user_id !== x.user_id && !inFerie(y));
  const bloccato = sostituiti.some((x) => !candidati(x).length);
  const d = apriDialog(`
    <div class="d-testa"><h3>Ferie${io ? "" : " · " + esc(s.nome || "")}</h3><button class="chiudi" data-chiudi aria-label="Chiudi">×</button></div>
    <form id="f-ferie">
      <p class="tenue" style="margin-top:0">Durante le ferie il sostituto riceve gli avvisi delle foto nuove dei ${io ? "tuoi" : "suoi"} pazienti
        e può segnarle come viste. Il veterinario di riferimento dei pazienti non cambia.</p>
      ${colleghi.length ? `
        <label>Chi ${io ? "ti" : "lo"} sostituisce?<select id="fe-sost" required>
          ${colleghi.map((x) => `<option value="${x.user_id}" ${x.user_id === s.sostituto_id ? "selected" : ""}>${esc(x.nome || "Senza nome")}${x.user_id === stato.utente.id ? " (tu)" : ""}</option>`).join("")}
        </select></label>
        <label>Ultimo giorno di ferie<input type="date" id="fe-fino" min="${oggi()}" value="${attive && s.ferie_fino ? s.ferie_fino : ""}" required></label>
        <p class="tenue piccolo-t" style="margin:-.5rem 0 .6rem">Le ferie iniziano subito. Il giorno dopo l'ultimo gli avvisi tornano da soli al veterinario di riferimento.</p>
        ${sostituiti.map((x) => `<div class="passa-sostituzione">
          <p style="margin:0 0 .4rem"><strong>${io ? "Stai sostituendo" : "Sta sostituendo"} ${esc(x.nome || "un collega")}${x.ferie_fino ? ` fino al ${fmtData(x.ferie_fino)}` : ""}.</strong></p>
          ${candidati(x).length ? `<label style="margin:0">Chi ${io ? "lo segue al posto tuo" : "lo segue al suo posto"}?<select data-passa="${x.user_id}" data-fino="${x.ferie_fino || ""}" required>
            ${candidati(x).map((y) => `<option value="${y.user_id}">${esc(y.nome || "Senza nome")}${y.user_id === stato.utente.id ? " (tu)" : ""}</option>`).join("")}
          </select></label>` : `<p class="msg" style="margin:0">Non c'è nessun altro libero che possa sostituire ${esc(x.nome || "il collega")}.</p>`}
        </div>`).join("")}`
      : `<p>Non ci sono altri veterinari disponibili come sostituto: gli altri sono in ferie.</p>`}
      <p class="msg" id="msg-ferie"></p>
      <div class="d-azioni">
        ${attive ? `<button type="button" class="btn" id="fe-fine">Ferie finite</button>` : `<button type="button" class="btn" data-chiudi>Annulla</button>`}
        ${colleghi.length && !bloccato ? `<button class="btn primario">${attive ? "Salva" : "Inizia le ferie"}</button>` : ""}
      </div>
    </form>`);
  const msg = $("#msg-ferie", d);
  const salva = async (sostituto, fino, btn) => {
    btn.disabled = true; msg.textContent = "";
    // Prima si passano le sostituzioni in corso, poi si salvano le ferie
    let error = null;
    if (sostituto) {
      for (const sel of $$("[data-passa]", d)) {
        ({ error } = await sb.rpc("imposta_ferie", { vet: sel.dataset.passa, sostituto: sel.value, fino: sel.dataset.fino || null }));
        if (error) break;
      }
    }
    if (!error) ({ error } = await sb.rpc("imposta_ferie", { vet, sostituto, fino }));
    if (error) {
      msg.textContent = manca10(error.message) ? MSG_AGG10 : error.message;
      btn.disabled = false;
      return;
    }
    d.close();
    cacheStaff = null;
    if (io) {
      const { data: st } = await sb.from("staff").select("*").eq("user_id", vet).maybeSingle();
      if (st) stato.io = st;
    }
    await leggiSostituzioni();
    toast(sostituto
      ? `${io ? "Buone ferie! " : ""}Gli avvisi vanno a ${nomeDi(staff, sostituto)}${fino ? ` fino al ${fmtData(fino)}` : ""}`
      : "Ferie finite: gli avvisi tornano al veterinario di riferimento");
    dopo();
  };
  $("#f-ferie", d).onsubmit = (e) => {
    e.preventDefault();
    salva($("#fe-sost", d).value, $("#fe-fino", d).value || null, e.submitter);
  };
  const fine = $("#fe-fine", d);
  if (fine) fine.onclick = () => salva(null, null, fine);
}

function layout(contenuto, indietro) {
  const sotto = stato.ruolo === "clinica"
    ? `Area clinica${stato.nome ? " · " + esc(stato.nome) : ""}`
    : esc(stato.cliente?.nome || "");
  return `
    <header class="top"><div class="top-in">
      ${indietro
        ? `<a class="indietro" href="${indietro}" aria-label="${tr("Indietro", "Back")}">←</a>`
        : `<img class="logo-s" src="logo.png" alt="">`}
      <div class="top-tit"><strong>${esc(NOME_CLINICA)}</strong><span>${sotto}</span></div>
      ${pulsanteLingua()}
      <button class="btn piccolo btn-account" id="b-account" title="Account" aria-label="Account">${ic("persona")}</button>
      <button class="btn piccolo" id="b-esci">${tr("Esci", "Log out")}</button>
    </div>
    ${stato.responsabile && !indietro ? `<nav class="schede"><div class="schede-in">
      <a href="#/" class="${location.hash.startsWith("#/gestione") ? "" : "attiva"}">Pazienti</a>
      <a href="#/gestione" class="${location.hash.startsWith("#/gestione") ? "attiva" : ""}">Gestione</a>
    </div></nav>` : ""}
    </header>
    <main class="contenuto">${contenuto}
      ${stato.ruolo === "cliente" ? `<p class="piede"><button type="button" class="link" id="b-guida">${tr("Come si usa", "How to use it")}</button> · <button type="button" class="link" id="b-privacy">${tr("Informativa sulla privacy", "Privacy notice")}</button></p>` : ""}
    </main>`;
}

function apriDialog(html, largo = false) {
  const d = document.createElement("dialog");
  d.className = "dialog" + (largo ? " largo" : "");
  d.innerHTML = `<div class="d-corpo">${html}</div>`;
  document.body.append(d);
  d.addEventListener("close", () => d.remove());
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
  $$("[data-chiudi]", d).forEach((b) => (b.onclick = () => d.close()));
  d.showModal();
  return d;
}

async function chiamaFunzione(body, riprova = true, funzione = FUNZIONE_GESTIONE) {
  const { data, error } = await sb.functions.invoke(funzione, { body });
  if (error) {
    const stato401 = error.context?.status === 401;
    // Accesso non più valido: si rinnova e si riprova una volta, senza far rientrare
    if (stato401 && riprova) {
      const { error: er } = await sb.auth.refreshSession();
      if (!er) return chiamaFunzione(body, false, funzione);
    }
    let msg = error.message;
    let dettaglio = "";
    try { const j = await error.context.json(); msg = j.errore || j.msg || j.message || msg; dettaglio = j.msg || j.message || ""; } catch { /* niente */ }
    if (stato401) {
      msg = /invalid jwt|jwt/i.test(dettaglio)
        ? "Supabase rifiuta l'accesso alla funzione (Verify JWT): nella funzione disattiva \"Verify JWT\" e premi Deploy."
        : "Accesso scaduto: premi Esci e rientra. Se succede ancora, la funzione su Supabase va controllata.";
      console.warn("Funzione: 401", dettaglio || msg);
    }
    throw new Error(msg);
  }
  return data;
}

// ---------------------------------------------------------------- file (Supabase e Backblaze)
// I file nuovi vanno su Backblaze B2 tramite la funzione "archivio" e hanno percorsi che iniziano con "b2/".
// Quelli caricati prima restano su Supabase e si vedono come sempre.
const eB2 = (p) => String(p || "").startsWith("b2/");

async function urlFirmati(percorsi, bucket = BUCKET) {
  const out = {};
  const vecchi = percorsi.filter((p) => !eB2(p));
  const nuovi = percorsi.filter(eB2);
  if (vecchi.length) {
    const { data, error } = await sb.storage.from(bucket).createSignedUrls(vecchi, 3600);
    if (error) throw error;
    data.filter((d) => d.signedUrl).forEach((d) => (out[d.path] = d.signedUrl));
  }
  if (nuovi.length) {
    try {
      const r = await chiamaFunzione({ azione: "link", percorsi: nuovi }, true, FUNZIONE_ARCHIVIO);
      Object.assign(out, r?.url || {});
    } catch (err) {
      console.warn("Archivio:", err.message);
      toast(tr("Alcune foto non si vedono: ", "Some photos can't be shown: ") + err.message, true);
    }
  }
  return out;
}

// Carica un file pronto su Backblaze e restituisce il percorso da salvare nel database
async function caricaFile(spazio, animaleId, { blob, tipo, estensione }) {
  const fd = new FormData();
  fd.append("azione", "carica");
  fd.append("spazio", spazio);
  fd.append("animale", animaleId);
  fd.append("file", new File([blob], `file.${estensione}`, { type: tipo }));
  const r = await chiamaFunzione(fd, true, FUNZIONE_ARCHIVIO);
  if (!r?.percorso) throw new Error(tr("caricamento non riuscito", "upload failed"));
  return r.percorso;
}

// Toglie i file: va chiamata DOPO aver cancellato le righe dal database
// (Backblaze cancella solo i file che il database non usa più)
async function eliminaFile(percorsi, bucket = BUCKET) {
  const vecchi = percorsi.filter((p) => p && !eB2(p));
  const nuovi = percorsi.filter(eB2);
  for (let i = 0; i < vecchi.length; i += 100) {
    await sb.storage.from(bucket).remove(vecchi.slice(i, i + 100)).catch(() => {});
  }
  for (let i = 0; i < nuovi.length; i += 500) {
    await chiamaFunzione({ azione: "elimina", percorsi: nuovi.slice(i, i + 500) }, true, FUNZIONE_ARCHIVIO)
      .catch((err) => console.warn("Archivio:", err.message));
  }
}

// Elimina un cliente con tutto: dati, foto, video, disegni e cartella chirurgica,
// anche i file su Backblaze (quelli li toglie il sito dopo l'eliminazione: prima si annotano i percorsi)
async function eliminaCliente(clienteId) {
  const { data: anim } = await sb.from("animali").select("id").eq("cliente_id", clienteId);
  const ids = (anim || []).map((a) => a.id);
  let suB2 = [];
  if (ids.length) {
    const { data: ff } = await sb.from("foto").select("id, percorso").in("animale_id", ids);
    const { data: vv } = await sb.from("cartella_privata").select("percorsi").in("animale_id", ids);
    const fotoIds = (ff || []).map((f) => f.id);
    const { data: dd } = fotoIds.length
      ? await sb.from("disegni").select("percorso").in("foto_id", fotoIds) : { data: [] };
    suB2 = [...(ff || []).map((f) => f.percorso), ...(dd || []).map((d) => d.percorso),
      ...(vv || []).flatMap((v) => v.percorsi || [])].filter(eB2);
  }
  await chiamaFunzione({ azione: "elimina", cliente_id: clienteId });
  if (suB2.length) await eliminaFile(suB2);
}

async function comprimi(file, max = 2400, qualita = 0.88) {
  let img;
  try {
    img = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    img = await new Promise((ok, ko) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => ko(new Error(`${tr("Formato non supportato", "Unsupported format")}: ${file.name}`));
      i.src = URL.createObjectURL(file);
    });
  }
  const s = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * s);
  c.height = Math.round(img.height * s);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, ko) =>
    c.toBlob((b) => (b ? ok(b) : ko(new Error(tr("Compressione non riuscita", "Could not process the photo")))), "image/jpeg", qualita));
}

// ---------------------------------------------------------------- cambio password (clienti e personale)
function dialogPassword() {
  const chi = stato.ruolo === "clinica"
    ? esc(nomeUtente(stato.utente.email))
    : `${tr("codice", "code")} <span class="codice">${esc(stato.cliente?.codice || "")}</span>`;
  const cliente = stato.ruolo === "cliente";
  const d = apriDialog(`
    <div class="d-testa"><h3>${tr("Il mio account", "My account")}</h3><button class="chiudi" data-chiudi aria-label="${tr("Chiudi", "Close")}">×</button></div>
    <p class="tenue piccolo-t" style="margin:-.4rem 0 1rem">${chi}</p>
    <h4 style="margin:0 0 .2rem">${tr("Sfondo", "Background")}</h4>
    <div class="scelte" id="sc-tema">
      <button type="button" data-v="chiaro">${ic("sole")} ${tr("Chiaro", "Light")}</button>
      <button type="button" data-v="scuro">${ic("luna")} ${tr("Scuro", "Dark")}</button>
      <button type="button" data-v="auto">${ic("auto")} ${tr("Come il telefono", "Like phone")}</button>
    </div>
    <h4 style="margin:0 0 .2rem">${tr("Grandezza del testo", "Text size")}</h4>
    <div class="scelte due-sc" id="sc-testo">
      <button type="button" data-v="normale">${tr("Normale", "Normal")}</button>
      <button type="button" data-v="grande" style="font-size:1.2em">${tr("Grande", "Large")}</button>
    </div>
    ${cliente ? `<div class="sezione-account riga-strumento">
      <div><h4 style="margin:0;color:var(--pericolo)">${ic("allerta")} ${tr("Quando chiamare il veterinario", "When to call the vet")}</h4></div>
      <button type="button" class="btn piccolo" id="b-urgenze">${tr("Leggi", "Read")}</button>
    </div>` : ""}
    <div class="sezione-account riga-strumento">
      <div><h4 style="margin:0">${tr("Qualcosa non funziona?", "Something not working?")}</h4>
        <p class="tenue piccolo-t" style="margin:.2rem 0 0">${tr("Raccontalo in due righe: arriva a chi gestisce la galleria.", "Tell us in a couple of lines: it reaches the people who run the gallery.")}</p></div>
      <button type="button" class="btn piccolo" id="b-problema">${tr("Segnala", "Report")}</button>
    </div>
    ${!cliente ? `<div class="sezione-account riga-strumento">
      <div><h4 style="margin:0">Ferie</h4>
        <p class="tenue piccolo-t" style="margin:.2rem 0 0">${inFerie(stato.io)
          ? `In ferie${stato.io.ferie_fino ? ` fino al ${fmtData(stato.io.ferie_fino)}` : ""}`
          : "Scegli chi riceve gli avvisi dei tuoi pazienti mentre sei via."}</p></div>
      <button type="button" class="btn piccolo" id="b-ferie">${inFerie(stato.io) ? "Cambia" : "Vado in ferie"}</button>
    </div>` : ""}
    ${cliente ? `<form id="f-codice" class="sezione-account">
      <h4>${tr("Nome utente", "Username")}</h4>
      <label>${tr("Nuovo nome utente", "New username")}<input id="c-nuovo" class="campo-codice" value="${esc(stato.cliente?.codice || "")}"
        autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="30" required></label>
      <p class="tenue piccolo-t" style="margin:-.5rem 0 .6rem">${tr("Da 4 a 30 tra lettere, numeri e trattini, per esempio MARIO-R. La password non cambia.",
        "4 to 30 letters, numbers and dashes, for example MARIO-R. Your password stays the same.")}</p>
      <p class="msg" id="msg-codice"></p>
      <div class="d-azioni"><button class="btn primario">${tr("Salva nome utente", "Save username")}</button></div>
    </form>
` : ""}
    <details class="sezione-account"><summary>${tr("Cambia password", "Change password")}</summary>
    <form id="f-password">
      <input type="text" autocomplete="username" value="${esc(stato.utente.email)}" style="display:none">
      <label>${tr("Nuova password", "New password")}<input id="p-nuova" type="password" autocomplete="new-password" minlength="8" required></label>
      <label>${tr("Ripeti la nuova password", "Repeat the new password")}<input id="p-ripeti" type="password" autocomplete="new-password" minlength="8" required></label>
      <label class="spunta-filtro"><input type="checkbox" id="p-mostra"> ${tr("Mostra le password", "Show passwords")}</label>
      <p class="tenue piccolo-t" style="margin:0">${tr("Almeno 8 caratteri. Se la dimentichi, il veterinario può dartene una nuova.",
        "At least 8 characters. If you forget it, your vet can give you a new one.")}</p>
      <p class="msg" id="msg-password"></p>
      <div class="d-azioni"><button type="button" class="btn" data-chiudi>${tr("Annulla", "Cancel")}</button>
        <button class="btn primario">${tr("Salva", "Save")}</button></div>
    </form></details>`);
  // Aspetto: si applica subito e resta salvato su questo telefono
  const scelte = (id, chiave, base) => {
    const box = $(`#${id}`, d);
    const segna = () => $$("button", box).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === leggi(chiave, base))));
    $$("button", box).forEach((b) => (b.onclick = () => {
      try { localStorage.setItem(chiave, b.dataset.v); } catch { /* niente */ }
      applicaAspetto(); segna();
    }));
    segna();
  };
  scelte("sc-tema", "tema", "auto");
  scelte("sc-testo", "testo", "normale");
  $$("[data-chiudi]", d).forEach((b) => (b.onclick = () => d.close()));
  const bf = $("#b-ferie", d);
  if (bf) bf.onclick = () => { d.close(); dialogFerie(stato.utente.id); };
  const bur = $("#b-urgenze", d);
  if (bur) bur.onclick = () => { d.close(); mostraAvvisoUrgenze(); };
  $("#b-problema", d).onclick = () => { d.close(); dialogProblema(); };
  const fc = $("#f-codice", d);
  if (fc) fc.onsubmit = async (e) => {
    e.preventDefault();
    const msg = $("#msg-codice", d);
    const nuovo = $("#c-nuovo", d).value.trim().toUpperCase().replace(/[\s-]+/g, "-");
    if (!/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(nuovo) || nuovo.length < 4) {
      msg.textContent = tr("Usa da 4 a 30 tra lettere, numeri e trattini (es. MARIO-R).", "Use 4 to 30 letters, numbers and dashes (e.g. MARIO-R).");
      return;
    }
    if (nuovo === stato.cliente.codice) { msg.textContent = tr("È già il tuo nome utente.", "That's already your username."); return; }
    const btn = e.submitter; btn.disabled = true; msg.textContent = "";
    try {
      await chiamaFunzione({ azione: "mio_codice", codice: nuovo });
      stato.cliente.codice = nuovo;
      d.close();
      toast(tr(`D'ora in poi entri con ${nuovo}`, `From now on you log in with ${nuovo}`));
      router();
    } catch (err) {
      msg.textContent = /sconosciuta|Solo la clinica/i.test(err.message)
        ? tr("Per ora non si può: chiedi al veterinario.", "Not available yet: please ask your vet.")
        : err.message;
      btn.disabled = false;
    }
  };
  $("#p-mostra", d).onchange = (e) =>
    $$("#p-nuova, #p-ripeti", d).forEach((i) => (i.type = e.target.checked ? "text" : "password"));

  $("#f-password", d).onsubmit = async (e) => {
    e.preventDefault();
    const msg = $("#msg-password", d);
    const nuova = $("#p-nuova", d).value;
    const uguale = tr("La nuova password è uguale a quella attuale.", "The new password is the same as the current one.");
    if (nuova.length < 8) { msg.textContent = tr("La nuova password deve avere almeno 8 caratteri.", "The new password must be at least 8 characters."); return; }
    if (nuova !== $("#p-ripeti", d).value) { msg.textContent = tr("Le due nuove password non sono uguali.", "The two new passwords don't match."); return; }
    const btn = e.submitter; btn.disabled = true; btn.textContent = tr("Salvataggio…", "Saving…"); msg.textContent = "";
    const fine = (testo) => { msg.textContent = testo; btn.disabled = false; btn.textContent = tr("Salva", "Save"); };
    const troppi = tr("Troppi tentativi. Aspetta qualche minuto e riprova.", "Too many attempts. Wait a few minutes and try again.");

    const { error } = await sb.auth.updateUser({ password: nuova });
    if (error) {
      return fine(/different|same/i.test(error.message) ? uguale
        : /weak|short|characters/i.test(error.message) ? tr("Password troppo debole: allungala o aggiungi numeri e simboli.",
          "Password too weak: make it longer or add numbers and symbols.")
        : tr("Non riuscito: ", "Failed: ") + error.message);
    }
    d.close();
    toast(tr("Password cambiata", "Password changed"));
  };
}

// ---------------------------------------------------------------- video brevi
// Il video non si carica così com'è: il sito lo "riguarda" in 720p (lato lungo 1280 px)
// con l'audio e lo registra di nuovo. Si tengono solo i primi 5 secondi.
// Un video del telefono da 10-15 MB diventa circa 1,5-2 MB.
const MAX_SECONDI_VIDEO = 5;
const LATO_VIDEO = 1280;
const BITRATE_VIDEO = 2_500_000; // bit al secondo
const BITRATE_AUDIO = 128_000;
const eVideo = (percorso) => /\.(mp4|webm)$/i.test(percorso || "");

function formatoVideo(conAudio = false) {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return null;
  // MP4 prima (si vede ovunque, anche su iPhone), poi WebM
  const tipi = conAudio
    ? ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
    : ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  for (const t of tipi) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return null;
}

// L'audio si legge a parte e si suona in una "presa" interna, non dagli altoparlanti.
// Il contesto audio va acceso al tocco del pulsante (Safari lo richiede): vedi sbloccaAudio().
let contestoAudio = null;
function sbloccaAudio() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!contestoAudio) contestoAudio = new AC();
    if (contestoAudio.state === "suspended") contestoAudio.resume().catch(() => {});
  } catch { contestoAudio = null; }
}

async function audioDelVideo(file) {
  if (!contestoAudio) return null;
  try {
    if (contestoAudio.state === "suspended") {
      await Promise.race([contestoAudio.resume(), new Promise((ok) => setTimeout(ok, 1000))]);
    }
    if (contestoAudio.state !== "running") return null;
    const dati = await file.arrayBuffer();
    const buffer = await new Promise((ok, ko) => {
      const p = contestoAudio.decodeAudioData(dati, ok, ko);
      if (p?.then) p.then(ok, ko);
    });
    return buffer && buffer.length ? buffer : null;
  } catch {
    return null; // video senza audio o formato che il browser non sa leggere: si va avanti senza
  }
}

async function comprimiVideo(file, avanzamento = () => {}) {
  const audio = await audioDelVideo(file);
  const mime = formatoVideo(!!audio) || formatoVideo(false);
  if (!mime) {
    throw new Error(tr("questo browser non riesce a preparare i video. Prova con Chrome o con Safari aggiornato.",
      "this browser can't prepare videos. Try Chrome or an up-to-date Safari."));
  }
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto";
  v.setAttribute("muted", ""); v.setAttribute("playsinline", "");
  // Alcuni browser (Safari) disegnano i fotogrammi solo se il video è nella pagina
  v.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none";
  document.body.append(v);
  const url = URL.createObjectURL(file);
  v.src = url;
  try {
    await new Promise((ok, ko) => {
      v.onloadeddata = ok;
      v.onerror = () => ko(new Error(tr("video non leggibile", "can't read this video")));
    });
    const s = Math.min(1, LATO_VIDEO / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(2, Math.round((v.videoWidth * s) / 2) * 2);
    c.height = Math.max(2, Math.round((v.videoHeight * s) / 2) * 2);
    const ctx = c.getContext("2d");
    const durata = Math.min(MAX_SECONDI_VIDEO, Number.isFinite(v.duration) && v.duration > 0 ? v.duration : MAX_SECONDI_VIDEO);

    const tracce = c.captureStream(30).getVideoTracks();
    let suono = null;
    if (audio) {
      const presa = contestoAudio.createMediaStreamDestination();
      suono = contestoAudio.createBufferSource();
      suono.buffer = audio;
      suono.connect(presa);
      tracce.push(...presa.stream.getAudioTracks());
    }
    const rec = new MediaRecorder(new MediaStream(tracce),
      { mimeType: mime, videoBitsPerSecond: BITRATE_VIDEO, audioBitsPerSecond: BITRATE_AUDIO });
    const pezzi = [];
    rec.ondataavailable = (e) => { if (e.data?.size) pezzi.push(e.data); };
    const finito = new Promise((ok) => (rec.onstop = ok));
    let attivo = true;
    const ferma = () => {
      if (!attivo) return;
      attivo = false; v.pause();
      try { suono?.stop(); } catch { /* già fermo */ }
      try { rec.stop(); } catch { /* già fermo */ }
    };

    const disegna = () => {
      if (!attivo) return;
      ctx.drawImage(v, 0, 0, c.width, c.height);
      avanzamento(Math.min(1, v.currentTime / durata));
      if (v.currentTime >= durata || v.ended) return ferma();
      if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(disegna); else requestAnimationFrame(disegna);
    };
    v.onended = ferma;
    await v.play();
    ctx.drawImage(v, 0, 0, c.width, c.height);
    rec.start(250);
    suono?.start(0, v.currentTime || 0);
    disegna();
    const sicurezza = setTimeout(ferma, (durata + 4) * 1000);
    await finito;
    clearTimeout(sicurezza);
    const blob = new Blob(pezzi, { type: mime.split(";")[0] });
    if (!blob.size) throw new Error(tr("video vuoto", "empty video"));
    return blob;
  } finally {
    URL.revokeObjectURL(url);
    v.remove();
  }
}

// Foto o video pronti da caricare: { blob, estensione, tipo }
// Ora dello scatto: dai dati EXIF della foto (si leggono prima di ridimensionarla,
// perché il ridimensionamento li cancella); altrimenti dalla data del file.
async function oraScatto(file) {
  try {
    if (file.type === "image/jpeg" || /\.jpe?g$/i.test(file.name)) {
      const t = leggiDataExif(new DataView(await file.slice(0, 256 * 1024).arrayBuffer()));
      if (t && !isNaN(t)) return t;
    }
  } catch { /* niente: si usa la data del file */ }
  return file.lastModified ? new Date(file.lastModified) : null;
}

function leggiDataExif(v) {
  if (v.getUint16(0) !== 0xffd8) return null;
  let p = 2;
  while (p + 10 < v.byteLength) {
    const marcatore = v.getUint16(p);
    if ((marcatore & 0xff00) !== 0xff00) return null;
    const lung = v.getUint16(p + 2);
    if (marcatore === 0xffe1 && v.getUint32(p + 4) === 0x45786966) { // "Exif"
      const t = p + 10;
      const le = v.getUint16(t) === 0x4949;
      const u16 = (o) => v.getUint16(t + o, le);
      const u32 = (o) => v.getUint32(t + o, le);
      const cerca = (ifd, tag) => {
        const n = u16(ifd);
        for (let i = 0; i < n; i++) if (u16(ifd + 2 + i * 12) === tag) return ifd + 2 + i * 12;
        return null;
      };
      const testo = (e) => {
        const n = u32(e + 4);
        const o = n > 4 ? u32(e + 8) : e + 8;
        let r = "";
        for (let i = 0; i < Math.min(n, 19); i++) r += String.fromCharCode(v.getUint8(t + o + i));
        return r;
      };
      const ifd0 = u32(4);
      const exif = cerca(ifd0, 0x8769);
      const e = (exif && cerca(u32(exif + 8), 0x9003)) || cerca(ifd0, 0x0132); // DateTimeOriginal, poi DateTime
      const m = e && testo(e).match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/);
      return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
    }
    p += 2 + lung;
  }
  return null;
}

// L'ora si mostra solo se lo scatto è del giorno scelto come "data della foto"
async function scattataIl(file, data) {
  const t = await oraScatto(file);
  if (t && dataLocale(t) === data) return t.toISOString();
  return data === oggi() ? new Date().toISOString() : null;
}

async function preparaFile(file, avanzamento) {
  if (file.type.startsWith("video/")) {
    const blob = await comprimiVideo(file, avanzamento);
    return { blob, estensione: blob.type === "video/mp4" ? "mp4" : "webm", tipo: blob.type };
  }
  return { blob: await comprimi(file), estensione: "jpg", tipo: "image/jpeg" };
}

function anteprimaFile(f) {
  const u = URL.createObjectURL(f);
  return f.type.startsWith("video/")
    ? `<video src="${u}#t=0.1" muted playsinline preload="metadata"></video><span class="icona-video" aria-hidden="true">▶</span>`
    : `<img src="${u}" alt="">`;
}

// Tre pulsanti: foto, video, galleria. I file scelti si sommano e si possono togliere.
function selettoreFoto(p, titolo = tr("Foto e video", "Photos and videos")) {
  return `<div class="scegli-foto">
    <span class="etichetta">${esc(titolo)}</span>
    <div class="due-btn tre">
      <label class="btn" for="${p}-camera">${ic("camera")} ${tr("Foto", "Photo")}</label>
      <label class="btn" for="${p}-video">${ic("video")} Video</label>
      <label class="btn" for="${p}-galleria">${ic("immagine")} ${tr("Galleria", "Gallery")}</label>
    </div>
    <input id="${p}-camera" type="file" accept="image/*" capture="environment">
    <input id="${p}-video" type="file" accept="video/*" capture="environment">
    <!-- Le estensioni oltre a image/* e video/* fanno aprire su Android la scelta completa
         (Galleria, Google Foto, cartelle di WhatsApp...) invece del solo selettore di foto -->
    <input id="${p}-galleria" type="file" accept="image/*,video/*,.jpg,.jpeg,.png,.webp,.heic,.heif,.mp4,.mov,.3gp" multiple>
    <p class="tenue piccolo-t nota-video">${tr(`Video: massimo ${MAX_SECONDI_VIDEO} secondi, con audio (se è più lungo si tengono i primi ${MAX_SECONDI_VIDEO}).`,
      `Videos: up to ${MAX_SECONDI_VIDEO} seconds, with sound (longer videos are cut to the first ${MAX_SECONDI_VIDEO}).`)}</p>
    <div class="anteprime" id="${p}-anteprime"></div>
  </div>`;
}

// Alcuni file scelti dalle cartelle (es. WhatsApp) arrivano senza tipo: lo ricava dall'estensione
const TIPI_EST = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic",
  heif: "image/heif", mp4: "video/mp4", mov: "video/quicktime", "3gp": "video/3gpp" };
function conTipo(f) {
  if (f.type && f.type !== "application/octet-stream") return f;
  const tipo = TIPI_EST[(f.name.split(".").pop() || "").toLowerCase()];
  return tipo ? new File([f], f.name, { type: tipo, lastModified: f.lastModified }) : f;
}

function collegaSelettore(p, massimo = Infinity) {
  const scelte = [];
  const disegna = () => {
    const box = $(`#${p}-anteprime`);
    box.innerHTML = scelte.map((f, i) => `<span class="ant">
      ${anteprimaFile(f)}
      <button type="button" class="togli" data-togli="${i}" aria-label="${tr("Togli questa foto", "Remove this photo")}">×</button></span>`).join("");
    $$("[data-togli]", box).forEach((b) => (b.onclick = () => { scelte.splice(+b.dataset.togli, 1); disegna(); }));
  };
  for (const id of [`${p}-camera`, `${p}-video`, `${p}-galleria`]) {
    const inp = $(`#${id}`);
    inp.onchange = () => {
      const nuove = [...inp.files].map(conTipo).filter((f) => /^(image|video)\//.test(f.type));
      const posto = massimo - scelte.length;
      if (nuove.length > posto) {
        toast(posto > 0
          ? tr(`Massimo ${massimo} foto: ne ho aggiunte ${posto}`, `Maximum ${massimo} photos: ${posto} added`)
          : tr(`Massimo ${massimo} foto per volta`, `Maximum ${massimo} photos at a time`), true);
      }
      scelte.push(...nuove.slice(0, Math.max(0, posto)));
      inp.value = "";
      disegna();
    };
  }
  return () => scelte;
}

// ---------------------------------------------------------------- avvio
async function avvio() {
  document.title = `${NOME_CLINICA} · Galleria`;
  if (!configurato) return paginaConfig();
  const { data: { session } } = await sb.auth.getSession();
  if (session) await caricaRuolo(session.user);
  sb.auth.onAuthStateChange((evento) => {
    // Se si è già usciti con Esci, la pagina di accesso è già aperta: non si ridisegna
    if (evento === "SIGNED_OUT" && stato.utente) {
      Object.assign(stato, { utente: null, ruolo: null, cliente: null, nome: "", responsabile: false, io: null, sostituisco: [], urgenzeViste: false });
      router();
    }
  });
  window.addEventListener("hashchange", router);
  router();
}

async function caricaRuolo(user) {
  const { data: st } = await sb.from("staff").select("*").eq("user_id", user.id).maybeSingle();
  if (st) {
    Object.assign(stato, { utente: user, ruolo: "clinica", nome: st.nome, responsabile: st.ruolo === "responsabile", io: st });
    cacheStaff = null;
    await leggiSostituzioni();
    sincronizzaIscrizione();
    return true;
  }
  // La colonna "lingua" esiste solo dopo l'aggiornamento 4: se manca si legge senza
  const { data: cl } = await sb.from("clienti").select("*").eq("user_id", user.id).maybeSingle();
  if (cl) {
    Object.assign(stato, { utente: user, ruolo: "cliente", cliente: cl });
    sincronizzaIscrizione();
    return true;
  }
  stato.msgLogin = tr("Questo account non è collegato a nessun cliente.", "This account is not linked to any client.");
  await sb.auth.signOut();
  return false;
}

// Pazienti urgenti (aggiornamento 11). Se la colonna non c'è ancora, la query si rifà senza.
async function conUrgente(query) {
  const r = await query(", urgente");
  return r.error && /urgente/.test(r.error.message) ? await query("") : r;
}
const bollinoUrgente = (a) => a?.urgente ? `<span class="badge urgente">${ic("allerta")} Urgente</span>` : "";

// Chi sto sostituendo in questo momento (se l'aggiornamento 10 non c'è, nessuno)
async function leggiSostituzioni() {
  stato.sostituisco = [];
  try {
    const { data, error } = await sb.from("staff")
      .select("user_id, nome, sostituto_id, ferie_fino").eq("sostituto_id", stato.utente.id);
    if (!error) stato.sostituisco = (data || []).filter(inFerie);
  } catch { /* niente */ }
}

// ---------------------------------------------------------------- informativa privacy
function privacyLetta() {
  if (stato.cliente?.privacy_il) return true;
  try { return localStorage.getItem(`privacy-${stato.utente?.id}`) === "1"; } catch { return false; }
}

// obbligatoria = al primo accesso del cliente: si chiude solo con "Ho letto"
function mostraPrivacy(obbligatoria = false) {
  const lingua = L();
  const d = apriDialog(`
    <div class="d-testa"><h3>${tr("Informativa sulla privacy", "Privacy notice")}</h3>
      ${obbligatoria ? "" : `<button class="chiudi" data-chiudi aria-label="${tr("Chiudi", "Close")}">×</button>`}</div>
    ${obbligatoria ? `<p class="avviso">${tr("Prima di iniziare, leggi come la clinica usa i tuoi dati e le foto.",
      "Before you start, please read how the clinic uses your data and photos.")}</p>` : ""}
    <div class="testo-privacy">${testoPrivacy(lingua, esc(NOME_CLINICA))}</div>
    <div class="d-azioni">${obbligatoria
      ? `<button class="btn primario grande pieno" id="b-ho-letto">${tr("Ho letto", "I have read it")}</button>`
      : `<button class="btn" data-chiudi>${tr("Chiudi", "Close")}</button>`}</div>`, true);
  if (obbligatoria) {
    d.addEventListener("cancel", (e) => e.preventDefault()); // niente Esc
    d.onclick = null;
    d.addEventListener("click", (e) => { if (e.target === d) e.stopImmediatePropagation(); }, true); // lo sfondo non chiude
    $("#b-ho-letto", d).addEventListener("click", async () => {
      try { localStorage.setItem(`privacy-${stato.utente.id}`, "1"); } catch { /* niente */ }
      d.close(); // si chiude subito; il salvataggio nel database avviene dopo
      controllaAvvisiCliente(); // poi l'avviso sulle urgenze
      try {
        const { error } = await sb.rpc("accetta_privacy");
        if (!error && stato.cliente) stato.cliente.privacy_il = new Date().toISOString();
      } catch { /* resta salvato su questo telefono */ }
    });
  }
  $$("[data-chiudi]", d).forEach((b) => (b.onclick = () => d.close()));
}

// ---------------------------------------------------------------- guida "Come si usa" (clienti)
function mostraComeSiUsa() {
  const d = apriDialog(`
    <div class="d-testa"><h3>${tr("Come si usa", "How to use it")}</h3>
      <button class="chiudi" data-chiudi aria-label="${tr("Chiudi", "Close")}">×</button></div>
    <div class="testo-guida">${testoComeSiUsa(L(), ic)}</div>
    <div class="d-azioni"><button class="btn primario pieno" data-chiudi>${tr("Ho capito", "Got it")}</button></div>`, true);
  $$("[data-chiudi]", d).forEach((b) => (b.onclick = () => d.close()));
}

// ---------------------------------------------------------------- avviso urgenze (clienti)
// Si vede subito dopo "Ho letto" della privacy; chi l'aveva già letta lo vede una volta al prossimo accesso.
// Si può rileggere da Account → "Quando chiamare il veterinario".
const chiaveUrgenze = () => `urgenze-${stato.utente?.id}`;
function urgenzeViste() {
  if (stato.urgenzeViste) return true;
  try { return localStorage.getItem(chiaveUrgenze()) === "1"; } catch { return true; }
}

// Privacy e avviso urgenze per i clienti: un controllo alla volta, e mai sopra un'altra finestra aperta
let avvisiInAttesa = false;
function controllaAvvisiCliente() {
  if (stato.ruolo !== "cliente" || avvisiInAttesa) return;
  avvisiInAttesa = true;
  setTimeout(() => {
    avvisiInAttesa = false;
    if (stato.ruolo !== "cliente" || document.querySelector("dialog[open]")) return;
    if (!privacyLetta()) mostraPrivacy(true);
    else if (!urgenzeViste()) mostraAvvisoUrgenze(true);
  }, 300);
}
function mostraAvvisoUrgenze(obbligatorio = false) {
  const d = apriDialog(`
    <div class="avviso-urgenze">
      <div class="icona-urgenze">${ic("allerta")}</div>
      <h2>${tr("SE IL TUO ANIMALE STA MALE, CHIAMA SUBITO IL VETERINARIO", "IF YOUR PET IS UNWELL, CALL THE VET RIGHT AWAY")}</h2>
      <p class="forte">${tr("Le foto NON vengono guardate subito. Possono passare ore o giorni, soprattutto la sera e nel fine settimana.",
        "Photos are NOT looked at right away. It can take hours or days, especially in the evening and at weekends.")}</p>
      <p>${tr("Non aspettare una risposta qui e telefona se:", "Don't wait for a reply here, phone if:")}</p>
      <ul>
        <li>${tr("la ferita <b>sanguina</b> o si è <b>riaperta</b>", "the wound is <b>bleeding</b> or has <b>reopened</b>")}</li>
        <li>${tr("è <b>gonfia</b>, molto rossa, calda o esce <b>pus</b> o cattivo odore", "it is <b>swollen</b>, very red, hot, or there is <b>pus</b> or a bad smell")}</li>
        <li>${tr("l'animale <b>non mangia</b>, è molto abbattuto, vomita o respira male", "your pet <b>won't eat</b>, is very weak, vomits or has trouble breathing")}</li>
        <li>${tr("si è tolto i punti o il collare", "it has removed the stitches or the cone")}</li>
        <li>${tr("hai qualsiasi dubbio che sia urgente", "you have any doubt that it could be urgent")}</li>
      </ul>
      <p class="tenue piccolo-t">${tr("Questa galleria serve a seguire la guarigione nel tempo, non sostituisce una visita.",
        "This gallery is for following healing over time, it does not replace a visit.")}</p>
      <button class="btn grande pieno btn-urgenze" id="b-capito">${tr("Ho capito", "I understand")}</button>
    </div>`, true);
  d.classList.add("dialog-urgenze");
  if (obbligatorio) {
    d.addEventListener("cancel", (e) => e.preventDefault());
    d.onclick = null;
    d.addEventListener("click", (e) => { if (e.target === d) e.stopImmediatePropagation(); }, true);
  }
  $("#b-capito", d).onclick = () => {
    stato.urgenzeViste = true;
    try { localStorage.setItem(chiaveUrgenze(), "1"); } catch { /* niente */ }
    d.close();
  };
}

// ---------------------------------------------------------------- segnala un problema
function descriviDispositivo() {
  const ua = navigator.userAgent;
  let sis = "Computer";
  if (/iPhone|iPad|iPod/.test(ua)) sis = `${(ua.match(/iPhone|iPad|iPod/) || ["iPhone"])[0]} iOS ${((ua.match(/OS (\d+(?:_\d+)*)/) || [])[1] || "?").replace(/_/g, ".")}`;
  else if (/Android/.test(ua)) {
    const modello = (ua.match(/Android [\d.]+; ([^;)]+)/) || [])[1];
    sis = `Android ${(ua.match(/Android ([\d.]+)/) || [])[1] || "?"}${modello && modello !== "K" ? ` (${modello.trim()})` : ""}`;
  } else if (/Windows/.test(ua)) sis = "Windows";
  else if (/Mac OS X/.test(ua)) sis = "Mac";
  const browser = /SamsungBrowser/.test(ua) ? "Samsung Internet" : /EdgA?\//.test(ua) ? "Edge" : /Firefox|FxiOS/.test(ua) ? "Firefox"
    : /CriOS|Chrome/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "altro browser";
  const app = matchMedia("(display-mode: standalone)").matches || navigator.standalone ? "app sulla schermata Home" : "nel browser";
  return `${sis} · ${browser} · ${app} · schermo ${screen.width}×${screen.height} · pagina ${location.hash || "#/"}`;
}

function dialogProblema() {
  const d = apriDialog(`
    <div class="d-testa"><h3>${tr("Segnala un problema", "Report a problem")}</h3><button class="chiudi" data-chiudi aria-label="${tr("Chiudi", "Close")}">×</button></div>
    <form id="f-problema">
      <label>${tr("Cosa non funziona?", "What isn't working?")}
        <textarea id="pr-testo" rows="4" maxlength="1000" required placeholder="${tr("Es. quando carico il video resta fermo su Preparo il video…", "E.g. when I upload the video it gets stuck on Preparing…")}"></textarea></label>
      <p class="tenue piccolo-t" style="margin:-.5rem 0 .8rem">${tr("Insieme al messaggio inviamo il tipo di telefono, per capire il problema:", "With your message we send the type of phone, to understand the problem:")}
        <br><span class="codice" style="font-size:.75rem">${esc(descriviDispositivo())}</span></p>
      <p class="avviso" style="color:var(--pericolo);background:var(--pericolo-chiaro)">${tr("Per l'animale che sta male non scrivere qui: chiama il veterinario.", "If your pet is unwell, don't write here: call the vet.")}</p>
      <p class="msg" id="msg-problema"></p>
      <div class="d-azioni"><button type="button" class="btn" data-chiudi>${tr("Annulla", "Cancel")}</button>
        <button class="btn primario">${tr("Invia", "Send")}</button></div>
    </form>`);
  $$("[data-chiudi]", d).forEach((b) => (b.onclick = () => d.close()));
  $("#f-problema", d).onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.submitter; btn.disabled = true;
    const { error } = await sb.rpc("segnala_problema", { testo: $("#pr-testo", d).value, dispositivo: descriviDispositivo() });
    if (error) {
      $("#msg-problema", d).textContent = /segnala_problema|schema cache|PGRST20/i.test(error.message)
        ? tr("Le segnalazioni non sono ancora attive.", "Reports are not active yet.") : error.message;
      btn.disabled = false;
      return;
    }
    d.close();
    toast(tr("Grazie! Segnalazione inviata", "Thank you! Report sent"));
  };
}

async function router() {
  if (!stato.utente) return paginaLogin();
  controllaAvvisiCliente();
  const [, sezione, id] = (location.hash.slice(1) || "/").split("/");
  try {
    if (sezione === "animale" && id) return await paginaAnimale(id);
    if (sezione === "cliente" && id && stato.ruolo === "clinica") return await paginaCliente(id);
    if (sezione === "cartella" && id && stato.ruolo === "clinica") return await paginaCartella(id);
    if (sezione === "gestione" && stato.responsabile) return await paginaGestione();
    return stato.ruolo === "clinica" ? await paginaClienti() : await paginaMieiAnimali();
  } catch (e) {
    mostra(layout(`<div class="card errore">${tr("Qualcosa è andato storto", "Something went wrong")}: ${esc(e.message)}</div>
      <a class="btn" href="#/">${tr("Torna all'inizio", "Back to start")}</a>`));
  }
}

// ---------------------------------------------------------------- pagine
function paginaConfig() {
  app.innerHTML = `<main class="login"><div class="logo">${ic("attrezzi")}</div><h1>Quasi pronto</h1>
    <div class="card" style="margin-top:1.5rem">
      <p>Il sito non è ancora collegato al database.</p>
      <p class="tenue">Apri <span class="codice">config.js</span> e inserisci l'indirizzo del progetto Supabase e la chiave anon (le trovi in Project Settings → API).</p>
    </div></main>`;
}

// Si apre sull'accesso dei clienti. Il personale usa il link in basso,
// e questo telefono se lo ricorda per la volta dopo.
function paginaLogin() {
  let clinica = false;
  try { clinica = localStorage.getItem("accesso-clinica") === "1"; } catch { /* niente */ }
  const it = () => clinica; // l'accesso clinica è sempre in italiano
  const t = (a, b) => (it() || linguaUtente() === "it" ? a : b);
  document.documentElement.lang = it() ? "it" : linguaUtente();
  const msgPrima = stato.msgLogin;
  stato.msgLogin = "";

  const disegna = (valoreUser = "") => {
    app.innerHTML = `
    <main class="login">
      ${clinica ? "" : `<div class="lingua-login">${pulsanteLingua()}</div>`}
      <div class="logo"><img src="logo.png" alt="${t("Logo della clinica", "Clinic logo")}"></div>
      <h1>${esc(NOME_CLINICA)}</h1>
      <p class="sub">${clinica ? "Accesso personale della clinica" : t("Le foto del tuo animale", "Your pet's photos")}</p>
      <form id="f-login" class="card form-login" novalidate>
        ${clinica
          ? `<label>Nome utente<input id="i-user" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="nome.cognome" required></label>`
          : `<label>${t("Codice cliente", "Client code")}
              <input id="i-user" class="campo-codice" autocomplete="username" autocapitalize="characters" spellcheck="false" placeholder="${t("Es. FIDO-482", "E.g. FIDO-482")}" required>
            </label>`}
        <label>Password
          <span class="campo-pass"><input id="i-pass" type="password" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" required>
          <button type="button" class="mostra-pass" id="b-occhio" aria-label="${t("Mostra la password", "Show password")}">${ic("occhio")}</button></span>
        </label>
        <button class="btn primario pieno grande" type="submit">${t("Entra", "Log in")}</button>
        <p class="msg" id="msg" role="alert">${esc(msgPrima)}</p>
      </form>
      ${clinica ? "" : `<button type="button" class="btn pieno btn-guida" id="b-guida">${ic("fumetto")} ${t("Come si usa? Guida in 5 passi", "How does it work? 5-step guide")}</button>`}
      ${clinica ? "" : `<p class="nota">${t(
        "Codice e password sono nel messaggio che ti ha mandato il veterinario. Se non li trovi, chiedi al veterinario una nuova password.",
        "Your code and password are in the message your vet sent you. If you can't find them, ask your vet for a new password.")}</p>`}
      ${clinica ? "" : cardInstalla()}
      ${clinica ? "" : `<p class="piede" style="margin-top:1rem"><button type="button" class="link" id="b-privacy">${t("Informativa sulla privacy", "Privacy notice")}</button></p>`}
      <p class="cambia-accesso"><button type="button" class="link" id="b-cambia">${clinica
        ? `← ${t("Sono un cliente", "I'm a client")}`
        : t("Accesso personale clinica", "Clinic staff login")}</button></p>
    </main>`;
    collegaInstalla();
    collegaLingua();
    $("#i-user").value = valoreUser;
    const bpr = $("#b-privacy");
    if (bpr) bpr.onclick = () => mostraPrivacy(false);
    const bgu = $("#b-guida");
    if (bgu) bgu.onclick = mostraComeSiUsa;

    $("#b-occhio").onclick = () => {
      const p = $("#i-pass");
      p.type = p.type === "password" ? "text" : "password";
    };
    $("#b-cambia").onclick = () => {
      clinica = !clinica;
      try { localStorage.setItem("accesso-clinica", clinica ? "1" : "0"); } catch { /* niente */ }
      disegna();
      $("#i-user").focus();
    };

    $("#f-login").onsubmit = async (e) => {
      e.preventDefault();
      const msg = $("#msg");
      // Il nome utente del personale si scrive minuscolo e senza spazi (es. mario.rossi)
      const valore = clinica ? $("#i-user").value.trim().replace(/\s+/g, "").toLowerCase() : $("#i-user").value.trim();
      const password = $("#i-pass").value;
      if (!valore || !password) { msg.textContent = t("Scrivi codice e password.", "Please enter your code and password."); return; }
      if (!clinica && (valore.includes("@") || /^[a-z]+\.[a-z]/i.test(valore))) {
        msg.textContent = t("Sembra un accesso del personale: in quel caso usa “Accesso personale clinica” qui sotto.",
          "That looks like a staff login: clinic staff should use “Clinic staff login” below.");
        return;
      }
      const emails = clinica
        ? (valore.includes("@") ? [valore.toLowerCase()]
          // Prima l'indirizzo giusto del personale, poi quello dei clienti
          // (alcuni account del personale sono stati registrati così)
          : [`${valore.toLowerCase()}@${STAFF_DOMINIO}`, `${valore.toLowerCase()}@${EMAIL_DOMINIO}`])
        : codiciPossibili(valore).map((c) => `${c.toLowerCase()}@${EMAIL_DOMINIO}`);
      const btn = e.submitter || $("#f-login button[type=submit]");
      btn.disabled = true; btn.textContent = t("Accesso…", "Logging in…"); msg.textContent = "";
      let data, error;
      for (const email of emails) {
        ({ data, error } = await sb.auth.signInWithPassword({ email, password }));
        if (!error || error.status === 429) break;
      }
      if (error) {
        btn.disabled = false; btn.textContent = t("Entra", "Log in");
        msg.textContent = error.status === 429
          ? t("Troppi tentativi. Aspetta qualche minuto e riprova.", "Too many attempts. Wait a few minutes and try again.")
          : clinica ? "Nome utente o password non corretti. Il nome utente è quello che compare in Gestione (es. mario.rossi); se lì vedi ancora un'email, entra con l'email."
          : t("Codice o password non corretti. Controlla di averli scritti come nel messaggio del veterinario.",
            "Wrong code or password. Check that you typed them exactly as in your vet's message.");
        return;
      }
      if (await caricaRuolo(data.user)) { location.hash = "#/"; router(); }
    };
  };
  disegna();
}

// Foto caricate dai proprietari che nessuno della clinica ha ancora aperto (aggiornamento 6)
async function fotoDaVedere() {
  try {
    const { data, error } = await conUrgente((u) => sb.from("foto")
      .select(`id, animale_id, creato_il, animali(nome, specie, veterinario_id${u}, clienti(nome))`)
      .is("vista_il", null).eq("autore_ruolo", "proprietario")
      .order("creato_il", { ascending: false }).limit(300));
    return error ? null : data;
  } catch { return null; }
}

function quandoFa(iso) {
  const min = Math.round((Date.now() - new Date(iso)) / 60000);
  if (min < 1) return "adesso";
  if (min < 60) return `${min} min fa`;
  const ore = Math.round(min / 60);
  if (ore < 24) return `${ore} ${ore === 1 ? "ora" : "ore"} fa`;
  const g = Math.round(ore / 24);
  return g === 1 ? "ieri" : `${g} giorni fa`;
}

async function paginaClienti() {
  const [{ data: clienti, error }, nuove, staff] = await Promise.all([
    conUrgente((u) => sb.from("clienti").select(`id, nome, codice, telefono, animali(id, nome, specie, veterinario_id${u})`).order("nome")),
    fotoDaVedere(),
    elencoStaff(),
  ]);
  if (error) throw error;

  mostra(layout(`
    ${cardInstalla()}${cardNotifiche()}${cardFerie(staff)}
    <div id="urgenti"></div>
    <div id="da-vedere"></div>
    <div class="riga-titolo"><h2>Clienti</h2>
      <button class="btn primario" id="b-nuovo">+ Nuovo cliente</button></div>
    <input id="cerca" class="cerca" type="search" placeholder="Cerca cliente, animale o codice…" aria-label="Cerca">
    <label class="spunta-filtro"><input type="checkbox" id="solo-miei"> Solo i miei pazienti${stato.sostituisco?.length ? " (e di chi sostituisco)" : ""}</label>
    <ul class="lista" id="lista"></ul>`));

  const disegnaDaVedere = (miei) => {
    if (!nuove) { $("#da-vedere").innerHTML = ""; return; }
    const perAnimale = new Map();
    for (const f of nuove) {
      if (miei && !seguoIo(f.animali?.veterinario_id)) continue;
      const g = perAnimale.get(f.animale_id) || { an: f.animali, quante: 0, ultima: f.creato_il };
      g.quante++;
      perAnimale.set(f.animale_id, g);
    }
    const totale = [...perAnimale.values()].reduce((t, g) => t + g.quante, 0);
    // Prima gli urgenti
    const gruppi = [...perAnimale.entries()].sort((a, b) => (b[1].an?.urgente ? 1 : 0) - (a[1].an?.urgente ? 1 : 0));
    $("#da-vedere").innerHTML = totale ? `<div class="card da-vedere">
      <div class="riga-titolo" style="margin-bottom:.6rem"><h3>${ic("camera")} Da vedere</h3><span class="conta">${totale}</span></div>
      <ul class="lista">${gruppi.map(([aid, g]) => `
        <li><a class="voce" href="#/animale/${aid}">
          <span class="ico" aria-hidden="true">${iniziale(g.an?.nome)}</span>
          <span class="info"><strong>${esc(g.an?.nome || "")} ${bollinoUrgente(g.an)}</strong>
            <span>${esc(g.an?.clienti?.nome || "")} · ${g.quante} ${g.quante === 1 ? "foto nuova" : "foto nuove"} · ${quandoFa(g.ultima)}</span></span>
          <span class="freccia">›</span></a></li>`).join("")}</ul></div>`
      : `<p class="tutto-visto">✓ Nessuna foto nuova da vedere${miei ? " tra i tuoi pazienti" : ""}</p>`;
  };

  // Riquadro dei pazienti urgenti (rispetta "Solo i miei pazienti")
  const disegnaUrgenti = (miei) => {
    const urg = clienti.flatMap((c) => c.animali.filter((a) => a.urgente && (!miei || seguoIo(a.veterinario_id)))
      .map((a) => ({ a, c })));
    $("#urgenti").innerHTML = urg.length ? `<div class="card urgenti">
      <div class="riga-titolo" style="margin-bottom:.6rem"><h3>${ic("allerta")} Urgenti</h3><span class="conta">${urg.length}</span></div>
      <ul class="lista">${urg.map(({ a, c }) => `
        <li><a class="voce" href="#/animale/${a.id}">
          <span class="ico" aria-hidden="true">${iniziale(a.nome)}</span>
          <span class="info"><strong>${esc(a.nome)}</strong>
            <span>${esc(c.nome)}${a.veterinario_id ? ` · ${esc(nomeDi(staff, a.veterinario_id))}` : ""}</span></span>
          <span class="freccia">›</span></a></li>`).join("")}</ul></div>` : "";
  };

  const disegna = () => {
    const q = $("#cerca").value.trim().toLowerCase();
    const miei = $("#solo-miei").checked;
    disegnaUrgenti(miei);
    disegnaDaVedere(miei);
    const trovati = clienti
      .filter((c) => !miei || c.animali.some((a) => seguoIo(a.veterinario_id)))
      .filter((c) => !q || [c.nome, c.codice, c.telefono, ...c.animali.map((a) => a.nome)]
        .some((v) => (v || "").toLowerCase().includes(q)));
    $("#lista").innerHTML = trovati.length ? trovati.map((c) => `
      <li><a class="voce" href="#/cliente/${c.id}">
        <span class="ico" aria-hidden="true">${iniziale(c.nome)}</span>
        <span class="info"><strong>${esc(c.nome)} ${c.animali.some((a) => a.urgente) ? bollinoUrgente({ urgente: true }) : ""}</strong>
          <span><span class="codice">${esc(c.codice)}</span> · ${c.animali.length ? esc(c.animali.map((a) => a.nome).join(", ")) : "nessun animale"}</span></span>
        <span class="freccia">›</span></a></li>`).join("")
      : `<li class="vuoto">${clienti.length ? "Nessun risultato." : "Ancora nessun cliente. Crea il primo con “Nuovo cliente”."}</li>`;
  };
  try { $("#solo-miei").checked = localStorage.getItem("solo-miei") === "1"; } catch { /* niente */ }
  disegna();
  $("#cerca").oninput = disegna;
  $("#solo-miei").onchange = (e) => {
    try { localStorage.setItem("solo-miei", e.target.checked ? "1" : "0"); } catch { /* niente */ }
    disegna();
  };
  $("#b-nuovo").onclick = dialogNuovoCliente;
  const bfm = $("#b-ferie-mie");
  if (bfm) bfm.onclick = () => dialogFerie(stato.utente.id);
}

async function dialogNuovoCliente() {
  const staff = await elencoStaff();
  const d = apriDialog(`
    <div class="d-testa"><h3>Nuovo cliente</h3><button class="chiudi" data-chiudi aria-label="Chiudi">×</button></div>
    <form id="f-nuovo">
      <label>Nome e cognome del proprietario<input name="nome" required autocomplete="off"></label>
      <label>Telefono (facoltativo)<input name="telefono" type="tel" autocomplete="off" placeholder="Per inviare i dati su WhatsApp"></label>
      <label>Lingua del cliente<select name="lingua"><option value="it">Italiano</option><option value="en">English (inglese)</option></select></label>
      <p class="tenue piccolo-t" style="margin:.2rem 0 .8rem">Primo animale (puoi aggiungerne altri dopo)</p>
      <div class="due">
        <label>Nome animale<input name="animale" autocomplete="off"></label>
        <label>Specie<select name="specie"><option>Cane</option><option>Gatto</option><option>Coniglio</option><option>Altro</option></select></label>
      </div>
      <label>Veterinario di riferimento<select name="vet">${opzioniVeterinari(staff, stato.utente.id)}</select></label>
      <p class="msg" id="msg-nuovo"></p>
      <div class="d-azioni"><button type="button" class="btn" data-chiudi>Annulla</button>
        <button class="btn primario">Crea e genera codice</button></div>
    </form>`);
  $$("[data-chiudi]", d).forEach((b) => (b.onclick = () => d.close()));
  $("#f-nuovo", d).onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const nome = f.get("nome").trim();
    if (!nome) { $("#msg-nuovo", d).textContent = "Inserisci il nome del cliente."; return; }
    const btn = e.submitter; btn.disabled = true; btn.textContent = "Creazione…";
    try {
      const animale = f.get("animale").trim();
      const r = await chiamaFunzione({ azione: "crea", nome, telefono: f.get("telefono").trim(), animale });
      if (animale) {
        const { error } = await sb.from("animali").insert({
          cliente_id: r.cliente.id, nome: animale, specie: f.get("specie"), veterinario_id: f.get("vet") || null,
        });
        if (error) toast("Cliente creato, ma l'animale non è stato salvato", true);
      }
      const lingua = f.get("lingua") === "en" ? "en" : "it";
      if (lingua === "en") await salvaLingua(r.cliente.id, lingua);
      d.close();
      location.hash = `#/cliente/${r.cliente.id}`;
      mostraCredenziali({ ...r.cliente, lingua }, r.codice, r.password);
    } catch (err) {
      $("#msg-nuovo", d).textContent = err.message;
      btn.disabled = false; btn.textContent = "Crea e genera codice";
    }
  };
}

// Lingua del cliente salvata nel database (dopo l'aggiornamento 4). Se la colonna manca, non succede niente.
async function salvaLingua(clienteId, lingua) {
  try { await sb.from("clienti").update({ lingua }).eq("id", clienteId); } catch { /* niente */ }
}
async function leggiLingua(clienteId) {
  try {
    const { data, error } = await sb.from("clienti").select("lingua").eq("id", clienteId).maybeSingle();
    return error ? null : data?.lingua || "it";
  } catch { return null; }
}

function testiCredenziali(l, { nome, sito, codice, password }) {
  return l === "en" ? {
    messaggio: `Hello ${nome}! Here are your login details for the ${NOME_CLINICA} photo gallery:\n\n` +
      `Website: ${sito}\nClient code: ${codice}\nPassword: ${password}\n\n` +
      `After your first login you can choose your own password with the Account button at the top.`,
    titolo: "Photo gallery", saluto: `Dear ${nome}, here are your login details:`,
    sito: "Website", codice: "Client code",
    nota: "After your first login you can choose your own password with the Account button at the top. If you lose it, your vet will give you a new one.",
  } : {
    messaggio: `Ciao ${nome}! Ecco i tuoi dati per la galleria foto di ${NOME_CLINICA}:\n\n` +
      `Sito: ${sito}\nCodice cliente: ${codice}\nPassword: ${password}\n\n` +
      `Dopo il primo accesso puoi scegliere una password tua con il pulsante Account in alto.`,
    titolo: "Galleria foto", saluto: `Gentile ${nome}, ecco i suoi dati di accesso:`,
    sito: "Sito", codice: "Codice cliente",
    nota: "Dopo il primo accesso può scegliere una password sua con il pulsante Account in alto. Se la perde, il veterinario gliene darà una nuova.",
  };
}

function mostraCredenziali(cliente, codice, password) {
  const sito = location.origin + location.pathname;
  let lingua = cliente.lingua === "en" ? "en" : "it";
  let tel = (cliente.telefono || "").replace(/\D/g, "").replace(/^00/, "");
  if (tel && !tel.startsWith("39") && tel.length <= 10) tel = "39" + tel;
  const testi = () => testiCredenziali(lingua, { nome: cliente.nome, sito, codice, password });

  const d = apriDialog(`
    <div class="d-testa"><h3>Dati di accesso · ${esc(cliente.nome)}</h3><button class="chiudi" data-chiudi aria-label="Chiudi">×</button></div>
    <div class="credenziali">
      <div><span>Codice cliente</span><span class="codice">${esc(codice)}</span></div>
      <div><span>Password</span><span class="codice">${esc(password)}</span></div>
    </div>
    <label>Lingua del messaggio<select id="c-lingua">
      <option value="it" ${lingua === "it" ? "selected" : ""}>Italiano</option>
      <option value="en" ${lingua === "en" ? "selected" : ""}>English (inglese)</option></select></label>
    <p class="avviso">La password si vede solo adesso. Consegnala ora al cliente: se la perde, basterà generarne una nuova.</p>
    <div class="d-azioni">
      <button class="btn" id="b-copia">Copia</button>
      <button class="btn" id="b-stampa">Stampa</button>
      <a class="btn primario" id="b-wa" target="_blank" rel="noopener">Invia su WhatsApp</a>
    </div>`);
  const aggiornaWa = () => { $("#b-wa", d).href = `https://wa.me/${tel}?text=${encodeURIComponent(testi().messaggio)}`; };
  aggiornaWa();
  $("#c-lingua", d).onchange = (e) => {
    lingua = e.target.value === "en" ? "en" : "it";
    aggiornaWa();
    if (cliente.id) salvaLingua(cliente.id, lingua); // così anche l'app e le notifiche del cliente usano questa lingua
  };
  $("#b-copia", d).onclick = async () => {
    try { await navigator.clipboard.writeText(testi().messaggio); toast("Copiato"); } catch { toast("Copia non riuscita", true); }
  };
  $("#b-stampa", d).onclick = () => {
    const w = window.open("", "_blank");
    if (!w) return toast("Consenti le finestre pop-up per stampare", true);
    const x = testi();
    w.document.write(`<!doctype html><html lang="${lingua}"><meta charset="utf-8"><title>${esc(x.titolo)}</title>
      <body style="font:18px/1.6 system-ui,sans-serif;padding:40px;max-width:600px">
      <h2>${esc(NOME_CLINICA)} · ${esc(x.titolo)}</h2><p>${esc(x.saluto)}</p>
      <p>${esc(x.sito)}: <b>${esc(sito)}</b><br>${esc(x.codice)}: <b style="font-family:monospace;font-size:22px">${esc(codice)}</b><br>
      Password: <b style="font-family:monospace;font-size:22px">${esc(password)}</b></p>
      <p style="color:#555">${esc(x.nota)}</p>
      <script>window.onload=()=>window.print()<\/script></body></html>`);
    w.document.close();
  };
}

// Il responsabile elimina tutti i clienti; un veterinario solo quelli con animali tutti suoi
function puoEliminareCliente(c) {
  if (stato.responsabile) return true;
  const a = c.animali || [];
  return a.length > 0 && a.every((x) => x.veterinario_id === stato.utente.id);
}

async function paginaCliente(id) {
  const { data: c, error } = await conUrgente((u) => sb
    .from("clienti").select(`id, nome, codice, telefono, animali(id, nome, specie, razza, veterinario_id${u}, foto(count))`)
    .eq("id", id).maybeSingle());
  if (error) throw error;
  if (!c) throw new Error("Cliente non trovato");
  const staff = await elencoStaff();
  const nomeVet = (vid) => staff.find((s) => s.user_id === vid)?.nome;
  c.lingua = await leggiLingua(c.id); // null se l'aggiornamento 4 non è installato

  mostra(layout(`
    <div class="card">
      <div class="riga-titolo" style="margin-bottom:.4rem"><h2>${esc(c.nome)}</h2></div>
      <p class="tenue" style="margin:0 0 1rem">Codice <span class="codice">${esc(c.codice)}</span>${c.telefono ? ` · ${esc(c.telefono)}` : ""}</p>
      ${c.lingua ? `<label class="riga-lingua">Lingua del cliente
        <select id="sel-lingua"><option value="it" ${c.lingua === "it" ? "selected" : ""}>Italiano</option>
        <option value="en" ${c.lingua === "en" ? "selected" : ""}>English (inglese)</option></select></label>` : ""}
      <div class="azioni">
        <button class="btn piccolo" id="b-reset">Nuova password</button>
        ${puoEliminareCliente(c) ? `<button class="btn piccolo pericolo" id="b-elimina">Elimina cliente</button>` : ""}
      </div>
      ${puoEliminareCliente(c) ? "" : `<p class="tenue piccolo-t" style="margin:.6rem 0 0">Puoi eliminare solo i clienti i cui animali sono tutti tuoi pazienti. Per gli altri chiedi al responsabile.</p>`}
    </div>
    <div class="riga-titolo"><h3>Animali</h3></div>
    <ul class="lista" style="margin-bottom:1rem">${c.animali.length ? c.animali.map((a) => `
      <li><a class="voce" href="#/animale/${a.id}">
        <span class="ico" aria-hidden="true">${iniziale(a.nome)}</span>
        <span class="info"><strong>${esc(a.nome)} ${bollinoUrgente(a)}</strong>
          <span>${esc([a.specie, a.razza].filter(Boolean).join(" · ") || "—")} · ${a.foto[0]?.count ?? 0} foto${a.veterinario_id ? ` · ${ic("stetoscopio")} ${esc(nomeVet(a.veterinario_id) || "")}` : ""}</span></span>
        <span class="freccia">›</span></a></li>`).join("")
      : `<li class="vuoto">Nessun animale. Aggiungilo qui sotto.</li>`}</ul>
    <form class="card" id="f-animale">
      <h3 style="margin-bottom:.8rem">Aggiungi animale</h3>
      <div class="due">
        <label>Nome<input name="nome" required autocomplete="off"></label>
        <label>Specie<select name="specie"><option>Cane</option><option>Gatto</option><option>Coniglio</option><option>Altro</option></select></label>
      </div>
      <label>Razza (facoltativa)<input name="razza" autocomplete="off"></label>
      <label>Veterinario di riferimento<select name="vet">${opzioniVeterinari(staff, stato.utente.id)}</select></label>
      <button class="btn primario">Aggiungi</button>
    </form>`, "#/"));

  $("#f-animale").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const nome = f.get("nome").trim();
    if (!nome) return;
    e.submitter.disabled = true;
    const { error } = await sb.from("animali").insert({
      cliente_id: c.id, nome, specie: f.get("specie"), razza: f.get("razza").trim() || null,
      veterinario_id: f.get("vet") || null,
    });
    if (error) { toast("Errore: " + error.message, true); e.submitter.disabled = false; return; }
    toast(`${nome} aggiunto`);
    paginaCliente(id);
  };

  const sl = $("#sel-lingua");
  if (sl) sl.onchange = async () => {
    c.lingua = sl.value === "en" ? "en" : "it";
    await salvaLingua(c.id, c.lingua);
    toast(c.lingua === "en" ? "Il cliente vedrà l'app in inglese" : "Il cliente vedrà l'app in italiano");
  };

  $("#b-reset").onclick = async (e) => {
    if (!confirm(`Generare una nuova password per ${c.nome}? Quella vecchia smetterà di funzionare.`)) return;
    e.target.disabled = true;
    try {
      const r = await chiamaFunzione({ azione: "reset", cliente_id: c.id });
      mostraCredenziali(c, r.codice, r.password);
    } catch (err) { toast(err.message, true); }
    e.target.disabled = false;
  };

  const bel = $("#b-elimina");
  if (bel) bel.onclick = async (e) => {
    if (!confirm(`Eliminare ${c.nome}, tutti i suoi animali e tutte le foto?\n\nNon si può annullare.`)) return;
    e.target.disabled = true;
    try {
      await eliminaCliente(c.id);
      location.hash = "#/";
    } catch (err) { toast(err.message, true); e.target.disabled = false; }
  };
}

// ---------------------------------------------------------------- gestione personale
async function paginaGestione() {
  const { data: staff, error } = await sb
    .from("staff").select("*").order("ruolo").order("nome");
  if (error) throw error;
  const io = stato.utente.id;

  // Spazio usato (aggiornamento 5). Se la funzione non c'è ancora, il riquadro spiega cosa fare.
  let spazio = null;
  try {
    const { data, error: es } = await sb.rpc("uso_spazio");
    spazio = es ? { errore: true } : (Array.isArray(data) ? data[0] : data);
  } catch { spazio = { errore: true }; }
  // Spazio su Backblaze (foto e video nuovi)
  let spazioB2 = null;
  try { spazioB2 = await chiamaFunzione({ azione: "spazio" }, true, FUNZIONE_ARCHIVIO); }
  catch (err) { spazioB2 = { errore: err.message }; }

  mostra(layout(`
    ${cardSpazioB2(spazioB2)}
    ${cardSpazio(spazio)}
    <div class="riga-titolo"><h2>Personale della clinica</h2></div>
    <ul class="lista" style="margin-bottom:1rem">${staff.map((s) => `
      <li class="voce" style="flex-wrap:wrap">
        <span class="ico" aria-hidden="true">${s.ruolo === "responsabile" ? ic("stella") : ic("stetoscopio")}</span>
        <span class="info"><strong>${esc(s.nome || "—")}${s.user_id === io ? " (tu)" : ""}</strong>
          <span><span class="codice">${esc(nomeUtente(s.email))}</span> · ${s.ruolo === "responsabile" ? "Responsabile" : "Veterinario"}</span>
          ${inFerie(s) ? `<span class="in-ferie">${ic("calendario")} In ferie${s.ferie_fino ? ` fino al ${fmtData(s.ferie_fino)}` : ""} · sostituto ${esc(nomeDi(staff, s.sostituto_id))}</span>` : ""}</span>
        <span class="azioni">${haNomeUtente(s.email) ? "" : `<button class="btn piccolo" data-utente="${s.user_id}">Passa a nome utente</button>`}
        ${"sostituto_id" in s ? `<button class="btn piccolo" data-ferie="${s.user_id}">Ferie</button>` : ""}
        ${s.user_id === io ? "" : `
          <button class="btn piccolo" data-reset="${s.user_id}">Nuova password</button>
          <button class="btn piccolo pericolo" data-rimuovi="${s.user_id}">Rimuovi</button>`}</span>
      </li>`).join("")}</ul>

    <form class="card" id="f-staff">
      <h3 style="margin-bottom:.8rem">Aggiungi veterinario</h3>
      <label>Nome e cognome<input name="nome" id="s-nome" required autocomplete="off" placeholder="Es. Dott.ssa Maria Bianchi"></label>
      <label>Nome utente<input name="utente" id="s-utente" required autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="maria.bianchi"></label>
      <p class="tenue piccolo-t" style="margin:-.5rem 0 .9rem">Si compila da solo. Servirà per entrare: solo lettere minuscole, numeri e punti.</p>
      <label>Ruolo<select name="ruolo">
        <option value="veterinario">Veterinario — crea clienti e carica foto</option>
        <option value="responsabile">Responsabile — anche gestione del personale</option>
      </select></label>
      <p class="msg" id="msg-staff"></p>
      <button class="btn primario">Crea account</button>
    </form>

    <details class="card sezione-gestione" id="g-statistiche">
      <summary><h3>${ic("grafico")} Statistiche</h3></summary><div class="corpo-sezione"></div></details>
    <details class="card sezione-gestione" id="g-inattivi">
      <summary><h3>${ic("dormiente")} Clienti inattivi</h3></summary><div class="corpo-sezione"></div></details>
    <details class="card sezione-gestione" id="g-registro">
      <summary><h3>${ic("registro")} Registro attività</h3></summary><div class="corpo-sezione"></div></details>`));

  // Le tre sezioni si caricano solo quando si aprono
  for (const [sel, carica] of [["#g-statistiche", sezioneStatistiche], ["#g-inattivi", sezioneInattivi], ["#g-registro", sezioneRegistro]]) {
    const det = $(sel);
    det.ontoggle = () => {
      if (!det.open || det.dataset.caricata) return;
      det.dataset.caricata = "1";
      const corpo = $(".corpo-sezione", det);
      corpo.innerHTML = `<p class="tenue">Caricamento…</p>`;
      carica(corpo).catch((err) => {
        det.dataset.caricata = "";
        corpo.innerHTML = `<p class="msg">${/statistiche|clienti_inattivi|registro|schema cache|PGRST20/i.test(err.message)
          ? "Va eseguito supabase/aggiornamento-11-urgenti-registro-statistiche.sql su Supabase."
          : esc(err.message)}</p>`;
      });
    };
  }

  // Il nome utente si propone da solo finché non lo si cambia a mano
  let utenteToccato = false;
  $("#s-utente").oninput = () => { utenteToccato = true; };
  $("#s-nome").oninput = () => { if (!utenteToccato) $("#s-utente").value = proponiUtente($("#s-nome").value); };

  $("#f-staff").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const btn = e.submitter;
    const utente = f.get("utente").trim().toLowerCase();
    if (!/^[a-z0-9]+(\.[a-z0-9]+)*$/.test(utente) || utente.length < 3) {
      $("#msg-staff").textContent = "Nome utente non valido: solo lettere minuscole, numeri e punti (es. mario.rossi).";
      return;
    }
    btn.disabled = true; btn.textContent = "Creazione…"; $("#msg-staff").textContent = "";
    try {
      const r = await chiamaFunzione({ azione: "crea_staff", nome: f.get("nome").trim(), utente, ruolo: f.get("ruolo") });
      await paginaGestione();
      mostraCredenzialiStaff(r);
    } catch (err) {
      const m = err.message.match(/Proposta: (\S+)/);
      if (m) { $("#s-utente").value = m[1]; utenteToccato = true; }
      $("#msg-staff").textContent = err.message.includes("email") || err.message.includes("Inserisci nome ed")
        ? "Va aggiornata la funzione gestione-clienti- su Supabase per usare i nomi utente."
        : err.message;
      btn.disabled = false; btn.textContent = "Crea account";
    }
  };

  // Account vecchi con email -> nome utente
  $$("[data-utente]").forEach((b) => (b.onclick = () => {
    const s = staff.find((x) => x.user_id === b.dataset.utente);
    const d = apriDialog(`
      <div class="d-testa"><h3>Nome utente · ${esc(s.nome || "")}</h3><button class="chiudi" data-chiudi aria-label="Chiudi">×</button></div>
      <form id="f-utente">
        <p class="tenue" style="margin-top:0">Ora entra con <b>${esc(s.email)}</b>. Dopo entrerà con il nome utente. La password non cambia.</p>
        <label>Nuovo nome utente<input id="u-nuovo" value="${esc(proponiUtente(s.nome))}" autocapitalize="off" autocorrect="off" spellcheck="false" required></label>
        <p class="msg" id="msg-utente"></p>
        <div class="d-azioni"><button type="button" class="btn" data-chiudi>Annulla</button><button class="btn primario">Salva</button></div>
      </form>`);
    $("#f-utente", d).onsubmit = async (e) => {
      e.preventDefault();
      const utente = $("#u-nuovo", d).value.trim().toLowerCase();
      const msg = $("#msg-utente", d);
      if (!/^[a-z0-9]+(\.[a-z0-9]+)*$/.test(utente) || utente.length < 3) {
        msg.textContent = "Solo lettere minuscole, numeri e punti (es. mario.rossi).";
        return;
      }
      e.submitter.disabled = true;
      try {
        await chiamaFunzione({ azione: "utente_staff", user_id: s.user_id, utente });
        d.close();
        toast(`D'ora in poi ${s.nome || "l'account"} entra con ${utente}`);
        if (s.user_id === io) toast(`D'ora in poi entri con ${utente}`);
        paginaGestione();
      } catch (err) {
        const m = err.message.match(/Proposta: (\S+)/);
        if (m) $("#u-nuovo", d).value = m[1];
        msg.textContent = /sconosciuta/i.test(err.message)
          ? "Va aggiornata la funzione gestione-clienti- su Supabase." : err.message;
        e.submitter.disabled = false;
      }
    };
  }));

  $$("[data-ferie]").forEach((b) => (b.onclick = () => dialogFerie(b.dataset.ferie, paginaGestione)));

  $$("[data-reset]").forEach((b) => (b.onclick = async () => {
    const s = staff.find((x) => x.user_id === b.dataset.reset);
    if (!confirm(`Generare una nuova password per ${s.nome}? Quella vecchia smetterà di funzionare.`)) return;
    b.disabled = true;
    try { mostraCredenzialiStaff(await chiamaFunzione({ azione: "reset_staff", user_id: s.user_id })); }
    catch (err) { toast(err.message, true); }
    b.disabled = false;
  }));

  $$("[data-rimuovi]").forEach((b) => (b.onclick = async () => {
    const s = staff.find((x) => x.user_id === b.dataset.rimuovi);
    const { count } = await sb.from("animali").select("id", { count: "exact", head: true }).eq("veterinario_id", s.user_id);
    const pazienti = count || 0;
    const colleghi = staff.filter((x) => x.user_id !== s.user_id);
    const d = apriDialog(`
      <div class="d-testa"><h3>Rimuovi ${esc(s.nome || "")}</h3><button class="chiudi" data-chiudi aria-label="Chiudi">×</button></div>
      <form id="f-rimuovi">
        <p style="margin-top:0">Non potrà più entrare. Le foto e le note che ha scritto restano.</p>
        ${pazienti ? `<label>A chi passo i suoi ${pazienti} ${pazienti === 1 ? "paziente" : "pazienti"}?
          <select id="r-passa">
            ${colleghi.map((x) => `<option value="${x.user_id}">${esc(x.nome || nomeUtente(x.email))}${x.user_id === stato.utente.id ? " (tu)" : ""}</option>`).join("")}
            <option value="">Nessuno: li assegno dopo (intanto gli avvisi vanno ai responsabili)</option>
          </select></label>` : `<p class="tenue piccolo-t">Non è veterinario di riferimento di nessun paziente.</p>`}
        <p class="msg" id="msg-rimuovi"></p>
        <div class="d-azioni"><button type="button" class="btn" data-chiudi>Annulla</button>
          <button class="btn pericolo">Rimuovi account</button></div>
      </form>`);
    $("#f-rimuovi", d).onsubmit = async (e) => {
      e.preventDefault();
      const passa_a = $("#r-passa", d)?.value || "";
      e.submitter.disabled = true;
      try {
        const r = await chiamaFunzione({ azione: "elimina_staff", user_id: s.user_id, passa_a });
        d.close();
        const a = colleghi.find((x) => x.user_id === passa_a);
        toast(r?.spostati ? `Account rimosso: ${r.spostati} pazienti passati a ${a?.nome || "un collega"}` : "Account rimosso");
        paginaGestione();
      } catch (err) {
        $("#msg-rimuovi", d).textContent = err.message;
        e.submitter.disabled = false;
      }
    };
  }));
}

// ---------------------------------------------------------------- statistiche (solo responsabile)
async function sezioneStatistiche(corpo) {
  const { data: st, error } = await sb.rpc("statistiche");
  if (error) throw error;
  const sett = st.settimane || [];
  const max = Math.max(1, ...sett.map((w) => w.proprietari + w.clinica));
  const ore = (h) => h == null ? "—" : h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${String(h).replace(".", ",")} ore` : `${Math.round(h / 24)} giorni`;
  corpo.innerHTML = `
    <div class="numeri">
      <div><strong>${st.clienti}</strong><span>clienti</span></div>
      <div><strong>${st.pazienti}</strong><span>pazienti</span></div>
      <div><strong>${st.urgenti}</strong><span>urgenti</span></div>
      <div><strong>${st.da_vedere}</strong><span>foto da vedere</span></div>
    </div>
    <h4>Foto caricate nelle ultime 8 settimane</h4>
    <div class="barre">${sett.map((w) => `
      <div class="col" title="${w.proprietari} dai proprietari, ${w.clinica} dalla clinica">
        <span class="num">${w.proprietari + w.clinica}</span>
        <div class="pila" style="height:${Math.round(((w.proprietari + w.clinica) / max) * 100)}%">
          <i class="p" style="flex:${w.proprietari}"></i><i class="c" style="flex:${w.clinica}"></i></div>
        <span class="et">${new Date(w.inizio).toLocaleDateString("it-IT", { day: "numeric", month: "short" })}</span>
      </div>`).join("")}</div>
    <p class="legenda"><span><i class="p"></i> Proprietari</span><span><i class="c"></i> Clinica</span></p>
    <h4>Veterinari · ultimi 30 giorni</h4>
    <div class="tabella-scorre"><table class="tabella">
      <thead><tr><th>Veterinario</th><th>Pazienti</th><th>Foto ricevute</th><th>Viste</th><th>Tempo per vederle</th><th>Risposte</th></tr></thead>
      <tbody>${(st.veterinari || []).map((v) => `<tr>
        <td>${esc(v.nome || "—")}</td><td>${v.pazienti}</td><td>${v.foto_ricevute}</td><td>${v.viste}</td>
        <td>${ore(v.ore_mediana)}</td><td>${v.risposte}</td></tr>`).join("")}</tbody>
    </table></div>
    <p class="tenue piccolo-t">"Tempo per vederle" è il tempo tipico tra quando il proprietario carica una foto e quando il veterinario la apre.</p>`;
}

// ---------------------------------------------------------------- clienti inattivi (solo responsabile)
async function sezioneInattivi(corpo) {
  corpo.innerHTML = `
    <label class="riga-lingua" style="margin-top:0">Nessuna attività da
      <select id="in-giorni"><option value="90">3 mesi</option><option value="180">6 mesi</option><option value="365" selected>1 anno</option></select></label>
    <p class="tenue piccolo-t" style="margin:.2rem 0 .8rem">Attività = ultimo accesso o ultima foto caricata.
      L'informativa dice ai clienti che i dati si tengono <b>12 mesi</b> dall'ultima attività: quelli più vecchi vanno eliminati.</p>
    <ul class="lista" id="in-lista"></ul>`;
  const carica = async () => {
    const lista = $("#in-lista", corpo);
    lista.innerHTML = `<li class="vuoto">Caricamento…</li>`;
    const { data, error } = await sb.rpc("clienti_inattivi", { giorni: +$("#in-giorni", corpo).value });
    if (error) throw error;
    const quando = (iso) => iso ? fmtData(iso.slice(0, 10)) : "mai";
    lista.innerHTML = data.length ? data.map((c) => `
      <li class="voce" style="flex-wrap:wrap">
        <span class="ico" aria-hidden="true">${iniziale(c.nome)}</span>
        <a class="info" href="#/cliente/${c.id}"><strong>${esc(c.nome)}</strong>
          <span><span class="codice">${esc(c.codice)}</span> · ${c.animali} ${c.animali === 1 ? "animale" : "animali"}</span>
          <span>Ultimo accesso: ${quando(c.ultimo_accesso)} · ultima foto: ${quando(c.ultima_foto)}</span></a>
        <span class="azioni"><button class="btn piccolo pericolo" data-elimina-inattivo="${c.id}">Elimina</button></span>
      </li>`).join("") : `<li class="vuoto">Nessun cliente inattivo in questo periodo.</li>`;
    $$("[data-elimina-inattivo]", lista).forEach((b) => (b.onclick = async () => {
      const c = data.find((x) => x.id === b.dataset.eliminaInattivo);
      if (!confirm(`Eliminare ${c.nome}, i suoi animali e tutte le foto?\n\nNon si può annullare.`)) return;
      b.disabled = true;
      try {
        await eliminaCliente(c.id);
        toast(`${c.nome} eliminato`);
        carica().catch((err) => toast(err.message, true));
      } catch (err) { toast(err.message, true); b.disabled = false; }
    }));
  };
  $("#in-giorni", corpo).onchange = () => carica().catch((err) => toast(err.message, true));
  await carica();
}

// ---------------------------------------------------------------- registro attività (solo responsabile)
async function sezioneRegistro(corpo) {
  const { data, error } = await sb.from("registro").select("*").order("quando", { ascending: false }).limit(300);
  if (error) throw error;
  corpo.innerHTML = `
    <input class="cerca" type="search" id="reg-cerca" placeholder="Cerca persona, paziente o azione…" aria-label="Cerca nel registro">
    <label class="spunta-filtro" style="margin:-.2rem 0 .5rem"><input type="checkbox" id="reg-problemi"> Solo problemi segnalati</label>
    <p class="tenue piccolo-t" style="margin:0 0 .8rem">Ultime 300 azioni. Il registro tiene un anno.</p>
    <ul class="registro" id="reg-lista"></ul>`;
  const disegna = () => {
    const q = $("#reg-cerca", corpo).value.trim().toLowerCase();
    const soloProblemi = $("#reg-problemi", corpo).checked;
    const righe = data.filter((r) => (!soloProblemi || r.azione === "Problema segnalato")
      && (!q || [r.chi_nome, r.azione, r.dettaglio].some((v) => (v || "").toLowerCase().includes(q))));
    $("#reg-lista", corpo).innerHTML = righe.length ? righe.map((r) => `
      <li class="${/eliminat|rimoss/i.test(r.azione) ? "grave" : r.azione === "Problema segnalato" ? "problema" : ""}">
        <span class="quando">${new Date(r.quando).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
        <span><strong>${esc(r.azione)}</strong> · ${esc(r.chi_nome || "—")}<br><span class="tenue">${esc(r.dettaglio || "")}</span></span>
      </li>`).join("") : `<li class="vuoto">${data.length ? "Nessun risultato." : "Ancora niente: le azioni compaiono da quando è installato il registro."}</li>`;
  };
  $("#reg-cerca", corpo).oninput = disegna;
  $("#reg-problemi", corpo).onchange = disegna;
  disegna();
}

// Limiti del piano gratuito di Supabase
const LIMITE_FILE = 1024 ** 3;        // 1 GB per tutte le foto (galleria + cartella)
const LIMITE_DATABASE = 500 * 1024 ** 2; // 500 MB

function misura(byte) {
  const b = Number(byte) || 0;
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toLocaleString("it-IT", { maximumFractionDigits: 2 })} GB`;
  if (b >= 1024 ** 2) return `${Math.round(b / 1024 ** 2)} MB`;
  return `${Math.round(b / 1024)} KB`;
}

function barra(usato, limite) {
  const pct = Math.min(100, (usato / limite) * 100);
  const livello = pct >= 95 ? "pieno" : pct >= 80 ? "attenzione" : "";
  return `<div class="barra-spazio ${livello}" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100">
    <span style="width:${pct.toFixed(1)}%"></span></div>`;
}

function cardSpazio(sp) {
  if (!sp) return "";
  if (sp.errore) {
    return `<div class="card"><strong>Spazio usato</strong>
      <p class="tenue piccolo-t" style="margin:.3rem 0 0">Per vederlo va eseguito
      <span class="codice">supabase/aggiornamento-5-spazio.sql</span> nel SQL Editor di Supabase.</p></div>`;
  }
  const file = Number(sp.byte_foto) + Number(sp.byte_cartella);
  const pct = Math.round((file / LIMITE_FILE) * 100);
  const pctDb = Math.round((Number(sp.byte_database) / LIMITE_DATABASE) * 100);
  const avviso = pct >= 95 ? `<p class="msg" style="margin-top:.6rem">Spazio quasi finito: presto non si potranno caricare altre foto.</p>`
    : pct >= 80 ? `<p class="avviso" style="margin:.6rem 0 0">Lo spazio per le foto sta finendo. Valutate di eliminare foto vecchie o di passare al piano a pagamento.</p>` : "";
  return `<div class="card spazio">
    <div class="riga-spazio"><strong>Spazio Supabase (foto vecchie)</strong><span>${misura(file)} di 1 GB · ${pct}%</span></div>
    ${barra(file, LIMITE_FILE)}
    <ul class="dettaglio-spazio">
      <li><span>Galleria condivisa</span><span>${Number(sp.numero_foto)} foto · ${misura(sp.byte_foto)}</span></li>
      <li><span>Cartella chirurgica</span><span>${Number(sp.numero_cartella)} foto · ${misura(sp.byte_cartella)}</span></li>
      <li><span>Database (testi)</span><span>${misura(sp.byte_database)} di 500 MB · ${pctDb}%</span></li>
    </ul>
    ${avviso}</div>`;
}

const LIMITE_B2 = 10 * 1000 ** 3; // 10 GB gratis su Backblaze (in GB "decimali", come li conta Backblaze)

function cardSpazioB2(sp) {
  if (!sp) return "";
  if (sp.errore) {
    return `<div class="card"><strong>Spazio su Backblaze</strong>
      <p class="tenue piccolo-t" style="margin:.3rem 0 0">Non disponibile: ${esc(sp.errore)}.
      Controlla che la funzione <span class="codice">archivio</span> sia pubblicata su Supabase con i Secrets di Backblaze.</p></div>`;
  }
  const file = Number(sp.byte_foto) + Number(sp.byte_cartella);
  const pct = Math.round((file / LIMITE_B2) * 100);
  const avviso = pct >= 95 ? `<p class="msg" style="margin-top:.6rem">Spazio quasi finito: presto non si potranno caricare altre foto e video.</p>`
    : pct >= 80 ? `<p class="avviso" style="margin:.6rem 0 0">Lo spazio sta finendo: valutate di eliminare foto e video vecchi.</p>` : "";
  return `<div class="card spazio">
    <div class="riga-spazio"><strong>Spazio su Backblaze</strong><span>${(file / 1000 ** 3).toLocaleString("it-IT", { maximumFractionDigits: 2 })} GB di 10 GB · ${pct}%</span></div>
    ${barra(file, LIMITE_B2)}
    <ul class="dettaglio-spazio">
      <li><span>Galleria condivisa</span><span>${Number(sp.numero_foto)} file · ${misura(sp.byte_foto)}</span></li>
      <li><span>Cartella chirurgica</span><span>${Number(sp.numero_cartella)} file · ${misura(sp.byte_cartella)}</span></li>
    </ul>
    <p class="tenue piccolo-t" style="margin:.6rem 0 0">Qui finiscono foto e video nuovi. Quelli caricati prima restano nello spazio Supabase qui sotto.</p>
    ${avviso}</div>`;
}

function mostraCredenzialiStaff({ nome, utente, email, password }) {
  const sito = location.origin + location.pathname;
  const nu = nomeUtente(utente || email);
  const testo = `Ciao ${nome}! Ecco il tuo accesso all'area clinica della galleria foto di ${NOME_CLINICA}:\n\n` +
    `Sito: ${sito}\n(in basso tocca "Accesso personale clinica")\nNome utente: ${nu}\nPassword: ${password}\n\n` +
    `Dopo il primo accesso puoi scegliere una password tua con il pulsante Account in alto.`;
  const d = apriDialog(`
    <div class="d-testa"><h3>Accesso · ${esc(nome)}</h3><button class="chiudi" data-chiudi aria-label="Chiudi">×</button></div>
    <div class="credenziali">
      <div><span>Nome utente</span><span class="codice">${esc(nu)}</span></div>
      <div><span>Password</span><span class="codice">${esc(password)}</span></div>
    </div>
    <p class="avviso">La password si vede solo adesso. Consegnala ora: se la perde, ne generi una nuova da qui.</p>
    <div class="d-azioni">
      <button class="btn" id="b-copia-s">Copia</button>
      <a class="btn primario" href="https://wa.me/?text=${encodeURIComponent(testo)}" target="_blank" rel="noopener">Invia su WhatsApp</a>
    </div>`);
  $("#b-copia-s", d).onclick = async () => {
    try { await navigator.clipboard.writeText(testo); toast("Copiato"); } catch { toast("Copia non riuscita", true); }
  };
}

async function paginaMieiAnimali() {
  const { data: animali, error } = await sb
    .from("animali").select("id, nome, specie, razza, foto(count)").order("nome");
  if (error) throw error;
  if (animali.length === 1 && !sessionStorage.getItem("visto-elenco")) {
    sessionStorage.setItem("visto-elenco", "1");
    location.hash = `#/animale/${animali[0].id}`;
    return;
  }
  mostra(layout(`
    ${cardInstalla()}${cardNotifiche()}
    <div class="riga-titolo"><h2>${tr("I tuoi animali", "Your pets")}</h2></div>
    <ul class="lista">${animali.length ? animali.map((a) => `
      <li><a class="voce" href="#/animale/${a.id}">
        <span class="ico" aria-hidden="true">${iniziale(a.nome)}</span>
        <span class="info"><strong>${esc(a.nome)}</strong>
          <span>${a.foto[0]?.count ?? 0} ${tr("foto", (a.foto[0]?.count ?? 0) === 1 ? "photo" : "photos")}</span></span>
        <span class="freccia">›</span></a></li>`).join("")
      : `<li class="vuoto">${tr("La clinica non ha ancora aggiunto i tuoi animali.", "The clinic hasn't added your pets yet.")}</li>`}</ul>`));
}

async function paginaAnimale(id) {
  const { data: an, error } = await sb
    .from("animali").select("*, clienti(nome)").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!an) throw new Error(tr("Animale non trovato", "Pet not found"));
  const dialogoAttivo = "prossimo_controllo" in an; // aggiornamento 6 installato
  const staff = stato.ruolo === "clinica" ? await elencoStaff() : [];
  const { data: foto, error: e2 } = await sb
    .from("foto").select("*").eq("animale_id", id)
    .order("data_foto", { ascending: false }).order("creato_il", { ascending: false });
  if (e2) throw e2;
  // Risposte della clinica e disegni (aggiornamento 6): se mancano, la pagina funziona lo stesso
  const ids = foto.map((f) => f.id);
  let commenti = [];
  let disegni = [];
  if (dialogoAttivo && ids.length) {
    const [rc, rd] = await Promise.all([
      sb.from("commenti").select("*").in("foto_id", ids).order("creato_il"),
      sb.from("disegni").select("*").in("foto_id", ids),
    ]);
    if (!rc.error) commenti = rc.data || [];
    if (!rd.error) disegni = rd.data || [];
  }
  const disegnoDi = Object.fromEntries(disegni.map((d) => [d.foto_id, d]));
  const url = await urlFirmati([...foto.map((f) => f.percorso), ...disegni.map((d) => d.percorso)]);
  const primo = foto.length ? foto.reduce((m, f) => (f.data_foto < m ? f.data_foto : m), foto[0].data_foto) : null;
  const clinica = stato.ruolo === "clinica";
  const mia = (f) => clinica || f.caricata_da === stato.utente.id;
  const nomeStaff = (uid) => staff.find((s) => s.user_id === uid)?.nome;
  const puoDisegnare = (f) => dialogoAttivo && !eVideo(f.percorso) && (!disegnoDi[f.id] || clinica || disegnoDi[f.id].autore === stato.utente.id);
  const nuova = (f) => clinica && f.autore_ruolo === "proprietario" && "vista_il" in f && !f.vista_il;
  const controllo = an.prossimo_controllo && an.prossimo_controllo >= oggi() ? an.prossimo_controllo : null;
  const vetAn = staff.find((s) => s.user_id === an.veterinario_id);

  mostra(layout(`
    ${cardInstalla()}${clinica ? "" : cardNotifiche()}
    <div class="card testata-animale">
      <span class="ico" aria-hidden="true">${iniziale(an.nome)}</span>
      <div><h2>${esc(an.nome)} ${clinica ? bollinoUrgente(an) : ""}</h2>
        <span class="tenue piccolo-t">${esc([specie(an.specie), an.razza].filter(Boolean).join(" · "))}${clinica && an.clienti ? ` · ${esc(an.clienti.nome)}` : ""}</span></div>
    </div>
    ${clinica ? schedeAnimale(id, "galleria") : ""}
    ${!clinica && an.foto_richiesta_il ? `<div class="card richiesta">
      <strong>${ic("camera")} ${tr(`La clinica ti chiede una nuova foto di ${esc(an.nome)}`, `The clinic asks for a new photo of ${esc(an.nome)}`)}</strong>
      <p class="piccolo-t" style="margin:.3rem 0 .7rem">${tr("Scattala con la stessa luce e distanza delle altre.", "Take it with the same light and distance as the others.")}</p>
      <a class="btn primario" href="#f-foto" id="b-vai-carica">${tr("Carica la foto", "Upload the photo")}</a></div>` : ""}
    ${!clinica && controllo ? `<div class="card controllo">${ic("calendario")} ${tr("Prossimo controllo in clinica", "Next check-up at the clinic")}: <strong>${fmtData(controllo)}</strong></div>` : ""}
    ${clinica ? `<div class="card"><label style="margin:0">Veterinario di riferimento
      <select id="sel-vet">${opzioniVeterinari(staff, an.veterinario_id)}</select></label>
      <p class="tenue piccolo-t" style="margin:.4rem 0 0">Riceve l'avviso quando il proprietario carica una foto. Se non c'è nessuno, l'avviso va ai responsabili.</p>
      ${"urgente" in an ? `<div class="riga-strumento riga-urgente">
        <span class="piccolo-t tenue">${an.urgente ? "Segnato urgente: compare in cima alla lista di tutti." : "Da tenere d'occhio? Segnalo urgente."}</span>
        <button class="btn piccolo ${an.urgente ? "" : "pericolo"}" id="b-urgente">${ic("allerta")} ${an.urgente ? "Togli urgente" : "Segna urgente"}</button></div>` : ""}
      ${inFerie(vetAn) ? `<p class="in-ferie" style="margin:.5rem 0 0">${ic("calendario")} In ferie${vetAn.ferie_fino ? ` fino al ${fmtData(vetAn.ferie_fino)}` : ""}: gli avvisi vanno a ${esc(nomeDi(staff, vetAn.sostituto_id))}</p>` : ""}</div>` : ""}
    ${clinica && dialogoAttivo ? `<div class="card strumenti-clinica">
      <div class="riga-strumento">
        <div><strong>Nuova foto dal proprietario</strong>
          <p class="tenue piccolo-t" style="margin:.2rem 0 0">${an.foto_richiesta_il
            ? `Richiesta inviata ${fmtData(an.foto_richiesta_il.slice(0, 10))} · in attesa`
            : "Il proprietario riceve una notifica e un avviso in alto nella galleria."}</p></div>
        ${an.foto_richiesta_il
          ? `<button class="btn piccolo" id="b-annulla-richiesta">Annulla richiesta</button>`
          : `<button class="btn primario piccolo" id="b-chiedi-foto">${ic("camera")} Chiedi una foto</button>`}
      </div>
      <label style="margin:1rem 0 0">Prossimo controllo (facoltativo)
        <span class="riga-data"><input type="date" id="i-controllo" value="${an.prossimo_controllo || ""}" min="${oggi()}">
        ${an.prossimo_controllo ? `<button type="button" class="btn piccolo" id="b-togli-controllo">Togli</button>` : ""}</span></label>
      <p class="tenue piccolo-t" style="margin:.4rem 0 0">Il proprietario vede la data in alto nella sua galleria.</p>
    </div>` : ""}
    ${clinica && !dialogoAttivo ? `<div class="card tenue piccolo-t">Per chiedere foto, rispondere sotto le foto e disegnare va eseguito
      <span class="codice">supabase/aggiornamento-6-dialogo.sql</span> su Supabase.</div>` : ""}

    <form class="card" id="f-foto">
      <h3 style="margin-bottom:.8rem">${tr("Aggiungi foto", "Add photos")}</h3>
      ${selettoreFoto("g")}
      <p class="consiglio">${ic("righello")} ${tr("Consiglio: metti una moneta o un righello accanto alla ferita, con la stessa luce e la stessa distanza ogni volta. Così il confronto tra le foto è affidabile.", "Tip: put a coin or a ruler next to the wound, with the same light and distance every time. This makes the photos easy to compare.")}</p>
      <label>${tr("Data della foto", "Photo date")}<input id="i-data" type="date" value="${oggi()}" max="${oggi()}" required></label>
      <label>${tr("Note e dettagli (facoltativo)", "Notes (optional)")}<textarea id="i-note" placeholder="${tr("Es. arrossamento ridotto, punti tolti, medicazione cambiata…", "E.g. less redness, stitches removed, dressing changed…")}"></textarea></label>
      <button class="btn primario pieno grande" id="b-carica">${tr("Carica", "Upload")}</button>
    </form>

    <div class="riga-titolo"><h3>${tr("Andamento", "Progress")} · ${foto.length} ${tr("foto", foto.length === 1 ? "photo" : "photos")}</h3>
      ${foto.filter((f) => !eVideo(f.percorso)).length >= 2 ? `<button class="btn piccolo" id="b-confronta">${tr("Confronta due foto", "Compare two photos")}</button>` : ""}</div>
    <div id="galleria">
      <div class="barra-confronto">${tr("Tocca due foto da confrontare", "Tap two photos to compare")}</div>
      <div class="timeline">${foto.length ? foto.map((f, i) => `
        <article class="foto-card" data-i="${i}">
          <span class="spunta" aria-hidden="true">✓</span>
          ${url[f.percorso] && eVideo(f.percorso) ? `<div class="foto-video"><video src="${url[f.percorso]}#t=0.1" controls playsinline loop preload="metadata"></video>${timbro(f)}</div>`
            : url[f.percorso] ? `<div class="foto-img"><img class="foto-base" src="${url[f.percorso]}" alt="${tr("Foto del", "Photo of")} ${fmtData(f.data_foto)}" loading="lazy">
            ${disegnoDi[f.id] && url[disegnoDi[f.id].percorso] ? `<img class="disegno" src="${url[disegnoDi[f.id].percorso]}" alt="" aria-hidden="true">` : ""}${timbro(f)}</div>`
            : `<p class="vuoto">${tr("Immagine non disponibile", "Image not available")}</p>`}
          <div class="foto-corpo">
            <div class="foto-riga">
              <strong>${fmtData(f.data_foto)}</strong>
              ${nuova(f) ? `<span class="badge nuova">Nuova</span>` : ""}
              <span class="giorno">${tr("Giorno", "Day")} ${giorniTra(primo, f.data_foto)}</span>
              <span class="badge ${f.autore_ruolo === "clinica" ? "clinica" : "proprietario"}">${f.autore_ruolo === "clinica" ? tr("Clinica", "Clinic") : tr("Proprietario", "Owner")}</span>
            </div>
            ${f.note ? `<p class="foto-note">${esc(f.note)}</p>` : ""}
            ${disegnoDi[f.id] ? `<p class="tenue piccolo-t" style="margin:.4rem 0 0">${ic("matita")} ${tr("Con disegno", "With drawing")}</p>` : ""}
            ${commenti.filter((c) => c.foto_id === f.id).map((c) => `
              <div class="commento">
                <div class="commento-testa"><strong>${ic("stetoscopio")} ${clinica ? esc(nomeStaff(c.autore) || "Clinica") : tr("Risposta della clinica", "Reply from the clinic")}</strong>
                  <span>${fmtData(c.creato_il.slice(0, 10))}</span>
                  ${clinica ? `<button class="chiudi piccola" data-elimina-commento="${c.id}" aria-label="Elimina risposta">×</button>` : ""}</div>
                <p>${esc(c.testo)}</p>
              </div>`).join("")}
            <div class="azioni" style="margin-top:.7rem">
              ${clinica && dialogoAttivo ? `<button class="btn piccolo" data-rispondi="${i}">${ic("fumetto")} Rispondi</button>` : ""}
              ${puoDisegnare(f) && url[f.percorso] ? `<button class="btn piccolo" data-disegna="${i}">${ic("matita")} ${tr("Disegna", "Draw")}</button>` : ""}
              ${mia(f) ? `<button class="btn piccolo pericolo" data-elimina="${i}">${tr("Elimina", "Delete")}</button>` : ""}
            </div>
            ${clinica && dialogoAttivo ? `<form class="form-risposta" data-form-risposta="${i}" hidden>
              <textarea maxlength="1000" placeholder="Es. Va bene, continuate così. Oppure: passate in clinica domani." required></textarea>
              <div class="d-azioni"><button type="button" class="btn piccolo" data-annulla-risposta="${i}">Annulla</button>
                <button class="btn primario piccolo">Invia al proprietario</button></div>
            </form>` : ""}
          </div>
        </article>`).join("")
      : `<div class="vuoto card">${tr("Nessuna foto ancora. Carica la prima qui sopra.", "No photos yet. Upload the first one above.")}</div>`}</div>
    </div>
    ${clinica && (stato.responsabile || an.veterinario_id === stato.utente.id) ? `<div style="margin-top:2rem"><button class="btn pericolo piccolo" id="b-elimina-animale">Elimina ${esc(an.nome)} e le sue foto</button></div>` : ""}
  `, clinica ? `#/cliente/${an.cliente_id}` : "#/"));

  const bu = $("#b-urgente");
  if (bu) bu.onclick = async () => {
    bu.disabled = true;
    const { error } = await sb.from("animali").update({ urgente: !an.urgente }).eq("id", id);
    if (error) { bu.disabled = false; toast(error.message, true); return; }
    toast(an.urgente ? "Non più urgente" : "Segnato urgente");
    paginaAnimale(id);
  };

  const sv = $("#sel-vet");
  if (sv) sv.onchange = async () => {
    sv.disabled = true;
    const { error } = await sb.from("animali").update({ veterinario_id: sv.value || null }).eq("id", id);
    sv.disabled = false;
    if (error) { toast(error.message, true); return; }
    toast(sv.value ? "Veterinario assegnato" : "Nessun veterinario assegnato");
  };

  // La clinica ha aperto la pagina: le foto nuove diventano "viste"
  const sonoIlVet = !an.veterinario_id || seguoIo(an.veterinario_id);
  if (clinica && dialogoAttivo && sonoIlVet && foto.some((f) => "vista_il" in f && !f.vista_il)) {
    sb.rpc("segna_viste", { animale: id }).then(() => {}, () => {});
  }

  const bvc = $("#b-vai-carica");
  if (bvc) bvc.onclick = (e) => { e.preventDefault(); $("#f-foto").scrollIntoView({ behavior: "smooth" }); };

  const bcf = $("#b-chiedi-foto");
  if (bcf) bcf.onclick = async () => {
    bcf.disabled = true;
    const { error } = await sb.from("animali").update({ foto_richiesta_il: new Date().toISOString() }).eq("id", id);
    if (error) { toast(error.message, true); bcf.disabled = false; return; }
    const r = await sb.functions.invoke(FUNZIONE_NOTIFICHE, { body: { richiesta: id } }).catch(() => ({}));
    toast(r?.data?.inviate > 0 ? "Richiesta inviata: il proprietario ha ricevuto la notifica"
      : "Richiesta salvata: il proprietario la vedrà quando apre la galleria (non ha notifiche attive)");
    paginaAnimale(id);
  };
  const bar = $("#b-annulla-richiesta");
  if (bar) bar.onclick = async () => {
    bar.disabled = true;
    const { error } = await sb.from("animali").update({ foto_richiesta_il: null }).eq("id", id);
    if (error) { toast(error.message, true); bar.disabled = false; return; }
    toast("Richiesta annullata");
    paginaAnimale(id);
  };

  const salvaControllo = async (data) => {
    const { error } = await sb.from("animali").update({ prossimo_controllo: data || null }).eq("id", id);
    if (error) { toast(error.message, true); return; }
    toast(data ? `Prossimo controllo: ${fmtData(data)}` : "Data del controllo tolta");
    paginaAnimale(id);
  };
  const inpControllo = $("#i-controllo");
  if (inpControllo) inpControllo.onchange = () => salvaControllo(inpControllo.value);
  const btc = $("#b-togli-controllo");
  if (btc) btc.onclick = () => salvaControllo(null);

  // Risposte della clinica sotto le foto
  $$("[data-rispondi]").forEach((b) => (b.onclick = () => {
    const form = $(`[data-form-risposta="${b.dataset.rispondi}"]`);
    form.hidden = false;
    $("textarea", form).focus();
  }));
  $$("[data-annulla-risposta]").forEach((b) => (b.onclick = () => {
    $(`[data-form-risposta="${b.dataset.annullaRisposta}"]`).hidden = true;
  }));
  $$("[data-form-risposta]").forEach((form) => (form.onsubmit = async (e) => {
    e.preventDefault();
    const f = foto[+form.dataset.formRisposta];
    const testo = $("textarea", form).value.trim();
    if (!testo) return;
    const btn = e.submitter; btn.disabled = true; btn.textContent = "Invio…";
    const { data: c, error } = await sb.from("commenti").insert({ foto_id: f.id, testo }).select("id").single();
    if (error) { toast(error.message, true); btn.disabled = false; btn.textContent = "Invia al proprietario"; return; }
    const r = await sb.functions.invoke(FUNZIONE_NOTIFICHE, { body: { commento: c.id } }).catch(() => ({}));
    toast(r?.data?.inviate > 0 ? "Risposta inviata al proprietario"
      : "Risposta salvata: il proprietario la vedrà quando apre la galleria");
    paginaAnimale(id);
  }));
  $$("[data-elimina-commento]").forEach((b) => (b.onclick = async () => {
    if (!confirm("Eliminare questa risposta? Il proprietario non la vedrà più.")) return;
    const { error } = await sb.from("commenti").delete().eq("id", b.dataset.eliminaCommento);
    if (error) { toast(error.message, true); return; }
    toast("Risposta eliminata");
    paginaAnimale(id);
  }));

  $$("[data-disegna]").forEach((b) => (b.onclick = () => {
    const f = foto[+b.dataset.disegna];
    const d = disegnoDi[f.id];
    editorDisegno(f, url[f.percorso], d, d && url[d.percorso], () => paginaAnimale(id));
  }));

  // scelta foto: fotocamera o galleria
  const fotoScelte = collegaSelettore("g");

  // caricamento
  $("#f-foto").onsubmit = async (e) => {
    e.preventDefault();
    sbloccaAudio(); // va fatto subito, al tocco, per leggere l'audio dei video
    const files = [...fotoScelte()];
    if (!files.length) return toast(tr("Scegli almeno una foto", "Choose at least one photo"), true);
    const data = $("#i-data").value || oggi();
    const note = $("#i-note").value.trim() || null;
    const btn = $("#b-carica");
    btn.disabled = true;
    let ok = 0;
    let ultima = null;
    for (const [n, file] of files.entries()) {
      btn.textContent = tr(`Caricamento ${n + 1} di ${files.length}…`, `Uploading ${n + 1} of ${files.length}…`);
      try {
        const scattata_il = await scattataIl(file, data);
        const { blob, estensione, tipo } = await preparaFile(file, (x) => {
          btn.textContent = tr(`Preparo il video ${n + 1} di ${files.length}… ${Math.round(x * 100)}%`,
            `Preparing video ${n + 1} of ${files.length}… ${Math.round(x * 100)}%`);
        });
        btn.textContent = tr(`Caricamento ${n + 1} di ${files.length}…`, `Uploading ${n + 1} of ${files.length}…`);
        const percorso = await caricaFile("foto", id, { blob, estensione, tipo });
        let { data: nuova, error: ei } = await sb.from("foto")
          .insert({ animale_id: id, percorso, data_foto: data, note, scattata_il }).select("id").single();
        // Senza l'aggiornamento 10 la colonna dell'ora non c'è: si salva senza
        if (ei && /scattata_il/.test(ei.message)) {
          ({ data: nuova, error: ei } = await sb.from("foto")
            .insert({ animale_id: id, percorso, data_foto: data, note }).select("id").single());
        }
        if (ei) { await eliminaFile([percorso]); throw ei; }
        ultima = nuova.id;
        ok++;
      } catch (err) {
        toast(`${tr("Errore su", "Error with")} ${file.name}: ${err.message}`, true);
      }
    }
    if (ok) {
      toast(ok === 1 ? tr("Foto caricata", "Photo uploaded") : tr(`${ok} foto caricate`, `${ok} photos uploaded`));
      avvisa(ultima, ok);
      paginaAnimale(id);
    }
    else { btn.disabled = false; btn.textContent = tr("Carica", "Upload"); }
  };

  // elimina foto
  $$("[data-elimina]").forEach((b) => (b.onclick = async (e) => {
    e.stopPropagation();
    const f = foto[+b.dataset.elimina];
    if (!confirm(tr(`Eliminare la foto del ${fmtData(f.data_foto)}?`, `Delete the photo from ${fmtData(f.data_foto)}?`))) return;
    b.disabled = true;
    const { error } = await sb.from("foto").delete().eq("id", f.id);
    if (error) { toast(error.message, true); b.disabled = false; return; }
    await eliminaFile([f.percorso, ...(disegnoDi[f.id] ? [disegnoDi[f.id].percorso] : [])]);
    toast(tr("Foto eliminata", "Photo deleted"));
    paginaAnimale(id);
  }));

  // zoom e confronto
  const galleria = $("#galleria");
  let confronto = false;
  let scelte = [];
  const azzera = () => {
    confronto = false; scelte = [];
    galleria.classList.remove("confronto-attivo");
    $$(".foto-card", galleria).forEach((c) => c.classList.remove("selez"));
    const b = $("#b-confronta");
    if (b) { b.classList.remove("attivo"); b.textContent = tr("Confronta due foto", "Compare two photos"); }
  };
  const bc = $("#b-confronta");
  if (bc) bc.onclick = () => {
    if (confronto) return azzera();
    confronto = true;
    galleria.classList.add("confronto-attivo");
    bc.classList.add("attivo"); bc.textContent = tr("Annulla confronto", "Cancel compare");
  };

  $$(".foto-card .foto-img", galleria).forEach((box) => (box.onclick = () => {
    const card = box.closest(".foto-card");
    const i = +card.dataset.i;
    const f = foto[i];
    if (!confronto) {
      const dis = disegnoDi[f.id] && url[disegnoDi[f.id].percorso];
      const d = apriDialog(`
        <div class="d-testa"><h3>${fmtData(f.data_foto)} · ${tr("giorno", "day")} ${giorniTra(primo, f.data_foto)}</h3>
          <button class="chiudi" data-chiudi aria-label="${tr("Chiudi", "Close")}">×</button></div>
        <div class="zoom"><div class="zoom-box"><img src="${url[f.percorso]}" alt="">
          ${dis ? `<img class="disegno" id="z-disegno" src="${dis}" alt="">` : ""}${timbro(f)}</div></div>
        ${f.note ? `<p class="foto-note">${esc(f.note)}</p>` : ""}
        ${dis || puoDisegnare(f) ? `<div class="d-azioni">
          ${dis ? `<button class="btn piccolo" id="z-mostra">${tr("Nascondi disegno", "Hide drawing")}</button>` : ""}
          ${puoDisegnare(f) ? `<button class="btn piccolo" id="z-disegna">${ic("matita")} ${tr("Disegna", "Draw")}</button>` : ""}</div>` : ""}`, true);
      const zm = $("#z-mostra", d);
      if (zm) zm.onclick = () => {
        const z = $("#z-disegno", d);
        z.hidden = !z.hidden;
        zm.textContent = z.hidden ? tr("Mostra disegno", "Show drawing") : tr("Nascondi disegno", "Hide drawing");
      };
      const zd = $("#z-disegna", d);
      if (zd) zd.onclick = () => { d.close(); editorDisegno(f, url[f.percorso], disegnoDi[f.id], dis, () => paginaAnimale(id)); };
      return;
    }
    if (scelte.includes(i)) { scelte = scelte.filter((x) => x !== i); card.classList.remove("selez"); return; }
    scelte.push(i); card.classList.add("selez");
    if (scelte.length === 2) {
      const [a, b] = scelte.map((x) => foto[x]).sort((x, y) => (x.data_foto < y.data_foto ? -1 : 1));
      const diff = giorniTra(a.data_foto, b.data_foto);
      apriDialog(`
        <div class="d-testa"><h3>${tr("Confronto", "Comparison")} · ${diff === 0 ? tr("stesso giorno", "same day") : tr(`${diff} ${diff === 1 ? "giorno" : "giorni"} di distanza`, `${diff} ${diff === 1 ? "day" : "days"} apart`)}</h3>
          <button class="chiudi" data-chiudi aria-label="${tr("Chiudi", "Close")}">×</button></div>
        <div class="confronto">
          ${[a, b].map((f) => `<figure><div class="zoom-box"><img src="${url[f.percorso]}" alt="">
            ${disegnoDi[f.id] && url[disegnoDi[f.id].percorso] ? `<img class="disegno" src="${url[disegnoDi[f.id].percorso]}" alt="">` : ""}${timbro(f)}</div>
            <figcaption><strong>${fmtData(f.data_foto)}</strong> · ${tr("giorno", "day")} ${giorniTra(primo, f.data_foto)}
            ${f.note ? `<br><span class="tenue">${esc(f.note)}</span>` : ""}</figcaption></figure>`).join("")}
        </div>`, true);
      azzera();
    }
  }));

  // elimina animale (solo clinica)
  const ba = $("#b-elimina-animale");
  if (ba) ba.onclick = async () => {
    if (!confirm(`Eliminare ${an.nome} e tutte le sue ${foto.length} foto?\n\nNon si può annullare.`)) return;
    ba.disabled = true;
    const percorsi = [...foto.map((f) => f.percorso), ...disegni.map((x) => x.percorso)];
    // anche i file della cartella chirurgica
    const { data: voci } = await sb.from("cartella_privata").select("percorsi").eq("animale_id", id);
    const privati = (voci || []).flatMap((v) => v.percorsi || []);
    // Prima si cancella dal database, poi i file (Backblaze toglie solo quelli non più usati)
    const { error } = await sb.from("animali").delete().eq("id", id);
    if (error) { toast(error.message, true); ba.disabled = false; return; }
    await eliminaFile(percorsi);
    await eliminaFile(privati, BUCKET_CARTELLA);
    toast(`${an.nome} eliminato`);
    location.hash = `#/cliente/${an.cliente_id}`;
  };
}

// ---------------------------------------------------------------- disegno sulle foto
// Il disegno è un'immagine trasparente grande come la foto, salvata accanto e mostrata sopra.
async function editorDisegno(f, urlFoto, disegno, urlDisegno, fatto) {
  const COLORI = [["#e11d48", tr("Rosso", "Red")], ["#facc15", tr("Giallo", "Yellow")], ["#2563eb", tr("Blu", "Blue")], ["#ffffff", tr("Bianco", "White")]];
  const d = apriDialog(`
    <div class="d-testa"><h3>${ic("matita")} ${tr("Disegna sulla foto", "Draw on the photo")}</h3>
      <button class="chiudi" data-chiudi aria-label="${tr("Chiudi", "Close")}">×</button></div>
    <p class="tenue piccolo-t" style="margin:-.4rem 0 .8rem">${tr("Usa il dito per cerchiare o indicare una zona.", "Use your finger to circle or point at an area.")}</p>
    <div class="editor-cornice"><div class="editor-box"><img id="e-foto" src="${urlFoto}" alt=""><canvas id="e-tela"></canvas></div></div>
    <div class="editor-strumenti">
      ${COLORI.map(([c, n], k) => `<button type="button" class="colore${k === 0 ? " attivo" : ""}" data-colore="${c}" style="background:${c}" aria-label="${n}"></button>`).join("")}
      <span class="spazio"></span>
      <button type="button" class="btn piccolo" id="e-annulla">↶ ${tr("Annulla", "Undo")}</button>
      <button type="button" class="btn piccolo" id="e-pulisci">${tr("Cancella tutto", "Clear")}</button>
    </div>
    <p class="msg" id="e-msg"></p>
    <div class="d-azioni">
      ${disegno ? `<button type="button" class="btn pericolo" id="e-elimina">${tr("Togli il disegno", "Remove drawing")}</button>` : ""}
      <button type="button" class="btn" data-chiudi>${tr("Chiudi", "Close")}</button>
      <button type="button" class="btn primario" id="e-salva">${tr("Salva", "Save")}</button>
    </div>`, true);

  const img = $("#e-foto", d);
  const tela = $("#e-tela", d);
  const ctx = tela.getContext("2d");
  await new Promise((ok) => (img.complete && img.naturalWidth ? ok() : (img.onload = ok, img.onerror = ok)));
  tela.width = img.naturalWidth || 1200;
  tela.height = img.naturalHeight || 900;

  // Il disegno già fatto si carica come base (scaricato a parte, così si può salvare di nuovo)
  let base = null;
  if (urlDisegno) {
    try { base = await createImageBitmap(await (await fetch(urlDisegno)).blob()); }
    catch { $("#e-msg", d).textContent = tr("Il nuovo disegno sostituirà quello vecchio.", "The new drawing will replace the old one."); }
  }
  let base_tolta = false;
  const tratti = [];
  let colore = COLORI[0][0];
  const spessore = Math.max(4, Math.round(Math.max(tela.width, tela.height) / 160));

  const ridisegna = () => {
    ctx.clearRect(0, 0, tela.width, tela.height);
    if (base && !base_tolta) ctx.drawImage(base, 0, 0, tela.width, tela.height);
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (const t of tratti) {
      ctx.strokeStyle = t.colore; ctx.lineWidth = spessore;
      ctx.beginPath();
      t.punti.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (t.punti.length === 1) ctx.lineTo(t.punti[0][0] + 0.1, t.punti[0][1]);
      ctx.stroke();
    }
  };
  ridisegna();

  const punto = (e) => {
    const r = tela.getBoundingClientRect();
    return [(e.clientX - r.left) * (tela.width / r.width), (e.clientY - r.top) * (tela.height / r.height)];
  };
  let attuale = null;
  tela.onpointerdown = (e) => {
    tela.setPointerCapture(e.pointerId);
    attuale = { colore, punti: [punto(e)] };
    tratti.push(attuale);
    ridisegna();
  };
  tela.onpointermove = (e) => { if (attuale) { attuale.punti.push(punto(e)); ridisegna(); } };
  tela.onpointerup = tela.onpointercancel = () => { attuale = null; };

  $$("[data-colore]", d).forEach((b) => (b.onclick = () => {
    colore = b.dataset.colore;
    $$("[data-colore]", d).forEach((x) => x.classList.toggle("attivo", x === b));
  }));
  $("#e-annulla", d).onclick = () => { if (tratti.length) tratti.pop(); else if (base) base_tolta = !base_tolta; ridisegna(); };
  $("#e-pulisci", d).onclick = () => { tratti.length = 0; base_tolta = true; ridisegna(); };

  const togli = async () => {
    const { error } = await sb.from("disegni").delete().eq("foto_id", f.id);
    if (error) throw error;
    await sb.storage.from(BUCKET).remove([disegno.percorso]).catch(() => {});
  };
  const be = $("#e-elimina", d);
  if (be) be.onclick = async () => {
    if (!confirm(tr("Togliere il disegno da questa foto?", "Remove the drawing from this photo?"))) return;
    try { await togli(); d.close(); toast(tr("Disegno tolto", "Drawing removed")); fatto(); }
    catch (err) { $("#e-msg", d).textContent = err.message; }
  };

  $("#e-salva", d).onclick = async (e) => {
    const btn = e.currentTarget;
    const vuoto = !tratti.length && (!base || base_tolta);
    btn.disabled = true; btn.textContent = tr("Salvataggio…", "Saving…");
    try {
      if (vuoto) {
        if (disegno) await togli();
      } else {
        const blob = await new Promise((ok, ko) => tela.toBlob((b) => (b ? ok(b) : ko(new Error("PNG"))), "image/png"));
        const percorso = `${f.animale_id}/${crypto.randomUUID()}-disegno.png`;
        const { error: eu } = await sb.storage.from(BUCKET).upload(percorso, blob, { contentType: "image/png" });
        if (eu) throw eu;
        const { error: ed } = await sb.from("disegni").upsert({ foto_id: f.id, percorso }, { onConflict: "foto_id" });
        if (ed) { await sb.storage.from(BUCKET).remove([percorso]); throw ed; }
        if (disegno) await sb.storage.from(BUCKET).remove([disegno.percorso]).catch(() => {});
      }
      d.close();
      toast(vuoto ? tr("Disegno tolto", "Drawing removed") : tr("Disegno salvato", "Drawing saved"));
      fatto();
    } catch (err) {
      $("#e-msg", d).textContent = tr("Non riuscito: ", "Failed: ") + err.message;
      btn.disabled = false; btn.textContent = tr("Salva", "Save");
    }
  };
}

// ---------------------------------------------------------------- cartella chirurgica (solo personale)
function schedeAnimale(id, attiva) {
  return `<nav class="interruttore" aria-label="Sezioni del paziente">
    <a href="#/animale/${id}" class="${attiva === "galleria" ? "attiva" : ""}">${ic("camera")} Galleria condivisa</a>
    <a href="#/cartella/${id}" class="${attiva === "cartella" ? "attiva" : ""}">chirurgia</a>
  </nav>`;
}

async function paginaCartella(id) {
  const { data: an, error } = await sb
    .from("animali").select("id, nome, specie, razza, cliente_id, clienti(nome)").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!an) throw new Error("Animale non trovato");
  const staff = await elencoStaff();
  const nomeStaff = (uid) => staff.find((s) => s.user_id === uid)?.nome || "Personale";

  const testata = `
    <div class="card testata-animale">
      <span class="ico" aria-hidden="true">${iniziale(an.nome)}</span>
      <div><h2>${esc(an.nome)}</h2>
        <span class="tenue piccolo-t">${esc([an.specie, an.razza].filter(Boolean).join(" · "))}${an.clienti ? ` · ${esc(an.clienti.nome)}` : ""}</span></div>
    </div>
    ${schedeAnimale(id, "cartella")}`;

  const { data: voci, error: e2 } = await sb
    .from("cartella_privata").select("*").eq("animale_id", id)
    .order("data_voce", { ascending: false }).order("creato_il", { ascending: false });
  if (e2) {
    const manca = e2.code === "42P01" || e2.code === "PGRST205" || /cartella_privata/.test(e2.message);
    if (!manca) throw e2;
    mostra(layout(`${testata}<div class="card errore">La cartella chirurgica non è ancora attiva.
      Va eseguito <span class="codice">supabase/aggiornamento-3-cartella-chirurgica.sql</span> nel SQL Editor di Supabase.</div>`,
      `#/cliente/${an.cliente_id}`));
    return;
  }
  const url = await urlFirmati(voci.flatMap((v) => v.percorsi || []), BUCKET_CARTELLA);
  const puoEliminare = (v) => stato.responsabile || v.autore === stato.utente.id;

  mostra(layout(`
    ${testata}
    <p class="privata-nota"> Visibile solo al personale della clinica. Il proprietario non la vede e non riceve avvisi.</p>

    <form class="card privata" id="f-voce">
      <h3 style="margin-bottom:.8rem">Nuova voce</h3>
      <label>Data<input id="v-data" type="date" value="${oggi()}" max="${oggi()}" required></label>
      <label>Note<textarea id="v-nota" placeholder="Es. intervento eseguito, reperti, cose da ricordare per il prossimo controllo…"></textarea></label>
      ${selettoreFoto("v", "Foto e video (facoltativi, massimo 10)")}
      <button class="btn primario pieno" id="b-salva-voce">Salva nella cartella</button>
    </form>

    <div class="riga-titolo"><h3>Cartella · ${voci.length} ${voci.length === 1 ? "voce" : "voci"}</h3></div>
    <div class="timeline">${voci.length ? voci.map((v, i) => `
      <article class="card voce-cartella">
        <div class="foto-riga">
          <strong>${fmtData(v.data_voce)}</strong>
          <span class="badge privata">${ic("stetoscopio")} ${esc(nomeStaff(v.autore))}</span>
        </div>
        ${v.nota ? `<p class="foto-note">${esc(v.nota)}</p>` : ""}
        ${v.percorsi?.length ? `<div class="miniature">${v.percorsi.map((p) => url[p] && eVideo(p)
          ? `<video src="${url[p]}#t=0.1" controls playsinline loop preload="metadata"></video>`
          : url[p]
          ? `<img src="${url[p]}" alt="Foto del ${fmtData(v.data_voce)}" loading="lazy" data-voce="${i}">`
          : `<span class="tenue piccolo-t">Immagine non disponibile</span>`).join("")}</div>` : ""}
        ${puoEliminare(v) ? `<div class="azioni" style="margin-top:.7rem"><button class="btn piccolo pericolo" data-elimina-voce="${i}">Elimina</button></div>` : ""}
      </article>`).join("")
    : `<div class="vuoto card">Nessuna voce ancora. Aggiungi la prima qui sopra.</div>`}</div>
  `, `#/cliente/${an.cliente_id}`));

  const fotoScelte = collegaSelettore("v", 10); // massimo 10 foto per voce

  $("#f-voce").onsubmit = async (e) => {
    e.preventDefault();
    sbloccaAudio(); // va fatto subito, al tocco, per leggere l'audio dei video
    const files = [...fotoScelte()];
    const nota = $("#v-nota").value.trim() || null;
    if (!nota && !files.length) return toast("Scrivi una nota o scegli almeno una foto", true);
    const btn = $("#b-salva-voce");
    btn.disabled = true;
    const percorsi = [];
    for (const [n, file] of files.entries()) {
      btn.textContent = `Caricamento ${n + 1} di ${files.length}…`;
      try {
        const { blob, estensione, tipo } = await preparaFile(file, (x) => {
          btn.textContent = `Preparo il video ${n + 1} di ${files.length}… ${Math.round(x * 100)}%`;
        });
        btn.textContent = `Caricamento ${n + 1} di ${files.length}…`;
        percorsi.push(await caricaFile("cartella", id, { blob, estensione, tipo }));
      } catch (err) {
        toast(`Errore su ${file.name}: ${err.message}`, true);
      }
    }
    if (files.length && !percorsi.length && !nota) { btn.disabled = false; btn.textContent = "Salva nella cartella"; return; }
    btn.textContent = "Salvataggio…";
    const { error: ei } = await sb.from("cartella_privata")
      .insert({ animale_id: id, data_voce: $("#v-data").value || oggi(), nota, percorsi });
    if (ei) {
      if (percorsi.length) await eliminaFile(percorsi, BUCKET_CARTELLA);
      toast("Errore: " + ei.message, true);
      btn.disabled = false; btn.textContent = "Salva nella cartella";
      return;
    }
    toast("Salvato nella cartella");
    paginaCartella(id);
  };

  $$("[data-elimina-voce]").forEach((b) => (b.onclick = async () => {
    const v = voci[+b.dataset.eliminaVoce];
    if (!confirm(`Eliminare la voce del ${fmtData(v.data_voce)}${v.percorsi?.length ? ` con ${v.percorsi.length} foto` : ""}?\n\nNon si può annullare.`)) return;
    b.disabled = true;
    const { error } = await sb.from("cartella_privata").delete().eq("id", v.id);
    if (error) { toast(error.message, true); b.disabled = false; return; }
    if (v.percorsi?.length) await eliminaFile(v.percorsi, BUCKET_CARTELLA);
    toast("Voce eliminata");
    paginaCartella(id);
  }));

  $$(".miniature img").forEach((img) => (img.onclick = () => {
    const v = voci[+img.dataset.voce];
    apriDialog(`
      <div class="d-testa"><h3>${fmtData(v.data_voce)} · ${ic("lucchetto")} Cartella chirurgica</h3>
        <button class="chiudi" data-chiudi aria-label="Chiudi">×</button></div>
      <div class="zoom"><img src="${img.src}" alt=""></div>
      ${v.nota ? `<p class="foto-note">${esc(v.nota)}</p>` : ""}`, true);
  }));
}

avvio();
