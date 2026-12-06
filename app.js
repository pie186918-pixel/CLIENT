import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import {
  SUPABASE_URL, SUPABASE_ANON_KEY, NOME_CLINICA, EMAIL_DOMINIO,
  FUNZIONE_GESTIONE, FUNZIONE_NOTIFICHE, VAPID_PUBLIC_KEY,
} from "./config.js";

const app = document.getElementById("app");
const configurato = /^https:\/\//.test(SUPABASE_URL) && !SUPABASE_ANON_KEY.includes("INSERISCI");
const sb = configurato ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
const BUCKET = "foto";
const BUCKET_CARTELLA = "cartella"; // cartella chirurgica: solo personale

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
const fmtData = (s) => new Date(s + "T12:00:00")
  .toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" });
const giorniTra = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 86400000);
const icona = (specie) => ({ cane: "🐕", gatto: "🐈", coniglio: "🐇", uccello: "🦜", cavallo: "🐎" }[(specie || "").toLowerCase()] || "🐾");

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
  if (!out.length) out.push(c);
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
  app.innerHTML = html;
  const esci = $("#b-esci");
  if (esci) esci.onclick = async () => {
    await togliIscrizione();
    await sb.auth.signOut();
    location.hash = "";
  };
  collegaInstalla();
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
    <button class="chiudi" id="x-installa" aria-label="Nascondi">×</button>
    <strong>📲 Installa la Galleria</strong>
    <div id="corpo-installa">${corpoInstalla()}</div></div>`;
}

function corpoInstalla() {
  if (isIOS()) {
    return `<ol class="passi">
      <li>Apri questa pagina in <b>Safari</b></li>
      <li>Tocca <b>Condividi</b> <span aria-hidden="true">⬆️</span></li>
      <li>Scegli <b>Aggiungi alla schermata Home</b></li>
      <li>Apri la Galleria dall'icona</li></ol>`;
  }
  if (promptInstalla) {
    return `<p class="tenue piccolo-t">Avrai l'icona sul telefono e riceverai le notifiche.</p>
      <button class="btn primario piccolo" id="b-installa">Installa</button>`;
  }
  const intent = `intent://${location.host}${location.pathname}#Intent;scheme=https;package=com.android.chrome;end`;
  return `<ol class="passi">
      <li>Apri in Chrome: <a class="btn piccolo" href="${intent}">Apri in Chrome</a></li>
      <li>Tocca <b>⋮</b> in alto a destra</li>
      <li>Scegli <b>Installa app</b> (o <b>Aggiungi a schermata Home</b>)</li></ol>`;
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
      <span style="flex:1">Notifiche attive su questo dispositivo</span>
      <button class="btn piccolo" id="b-prova-notifiche">Prova</button>
      <button class="chiudi" id="x-notifiche" aria-label="Nascondi">×</button></div>`;
  }
  if (pushSupportato() && Notification.permission === "denied") return "";
  const chi = stato.ruolo === "clinica" ? "un proprietario carica una foto di un tuo paziente" : "la clinica aggiunge una foto";
  let corpo;
  if (isIOS() && !standalone()) {
    return ""; // su iPhone prima va installata: lo spiega il riquadro "Installa"
  } else if (!pushSupportato()) {
    return "";
  } else {
    corpo = `<button class="btn primario piccolo" id="b-notifiche" style="margin-top:.6rem">Attiva notifiche</button>`;
  }
  return `<div class="card" id="card-notifiche" style="position:relative">
    <button class="chiudi" id="x-notifiche" aria-label="Nascondi" style="position:absolute;top:6px;right:6px">×</button>
    <strong>Ricevi un avviso</strong>
    <p class="tenue piccolo-t" style="margin:.2rem 2rem 0 0">Ti arriva una notifica sul telefono quando ${chi}.</p>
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
    if (!reg) throw new Error("Questo browser non supporta le notifiche");
    const permesso = await Notification.requestPermission();
    if (permesso !== "granted") throw new Error("Notifiche non consentite. Puoi attivarle dalle impostazioni del browser.");
    await navigator.serviceWorker.ready;
    await salvaIscrizione(reg);
    $("#card-notifiche")?.remove();
    toast("Notifiche attivate");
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
    await reg.showNotification("Prova 1 di 2", {
      body: "Questa notifica è creata dal telefono stesso.", icon: "icona-192.png", tag: "prova-locale",
    });
    await salvaIscrizione(reg);
    const { data, error } = await sb.functions.invoke(FUNZIONE_NOTIFICHE, { body: { prova: true } });
    if (error) {
      let msg = error.message;
      try { msg = (await error.context.json()).errore || msg; } catch { /* niente */ }
      throw new Error(msg);
    }
    if (data?.inviate > 0) {
      toast(`Prova 2 spedita a ${data.inviate} dispositiv${data.inviate === 1 ? "o" : "i"}: deve arrivare tra pochi secondi`);
    } else if (data?.errori?.length) {
      toast("Prova 2 non consegnata: " + data.errori[0], true);
    } else if (data && !("destinatari" in data)) {
      toast("La funzione notifiche su Supabase va aggiornata", true);
    } else {
      toast("Nessun dispositivo iscritto per questo account", true);
    }
  } catch (err) {
    toast("Prova non riuscita: " + err.message, true);
  }
  btn.disabled = false;
}

async function avvisa(fotoId, quante) {
  try {
    const { data, error } = await sb.functions.invoke(FUNZIONE_NOTIFICHE, { body: { foto_id: fotoId, quante } });
    if (error) {
      let msg = error.message;
      try { msg = (await error.context.json()).errore || msg; } catch { /* niente */ }
      toast("Avviso non inviato: " + msg, true);
    } else if (data?.inviate > 0) {
      toast(data.inviate === 1 ? "Avviso inviato" : `Avviso inviato a ${data.inviate} dispositivi`);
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
    toast("Avviso non inviato: " + err.message, true);
  }
}

// Elenco dei veterinari (per il menu "Veterinario di riferimento")
let cacheStaff = null;
async function elencoStaff() {
  if (cacheStaff) return cacheStaff;
  const { data } = await sb.from("staff").select("user_id, nome").order("nome");
  cacheStaff = data || [];
  return cacheStaff;
}
function opzioniVeterinari(staff, scelto) {
  return `<option value="">— Nessuno —</option>` + staff.map((s) =>
    `<option value="${s.user_id}" ${s.user_id === scelto ? "selected" : ""}>${esc(s.nome || "Senza nome")}${s.user_id === stato.utente.id ? " (tu)" : ""}</option>`).join("");
}

function layout(contenuto, indietro) {
  const sotto = stato.ruolo === "clinica"
    ? `Area clinica${stato.nome ? " · " + esc(stato.nome) : ""}`
    : esc(stato.cliente?.nome || "");
  return `
    <header class="top"><div class="top-in">
      ${indietro
        ? `<a class="indietro" href="${indietro}" aria-label="Indietro">←</a>`
        : `<img class="logo-s" src="logo.png" alt="">`}
      <div class="top-tit"><strong>${esc(NOME_CLINICA)}</strong><span>${sotto}</span></div>
      <button class="btn piccolo" id="b-account" title="Cambia password" aria-label="Cambia password">🔑</button>
      <button class="btn piccolo" id="b-esci">Esci</button>
    </div>
    ${stato.responsabile && !indietro ? `<nav class="schede"><div class="schede-in">
      <a href="#/" class="${location.hash.startsWith("#/gestione") ? "" : "attiva"}">Pazienti</a>
      <a href="#/gestione" class="${location.hash.startsWith("#/gestione") ? "attiva" : ""}">Gestione</a>
    </div></nav>` : ""}
    </header>
    <main class="contenuto">${contenuto}</main>`;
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

async function chiamaFunzione(body) {
  const { data, error } = await sb.functions.invoke(FUNZIONE_GESTIONE, { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).errore || msg; } catch { /* niente */ }
    throw new Error(msg);
  }
  return data;
}

async function urlFirmati(percorsi, bucket = BUCKET) {
  if (!percorsi.length) return {};
  const { data, error } = await sb.storage.from(bucket).createSignedUrls(percorsi, 3600);
  if (error) throw error;
  return Object.fromEntries(data.filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
}

async function comprimi(file, max = 1600, qualita = 0.85) {
  let img;
  try {
    img = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    img = await new Promise((ok, ko) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => ko(new Error(`Formato non supportato: ${file.name}`));
      i.src = URL.createObjectURL(file);
    });
  }
  const s = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * s);
  c.height = Math.round(img.height * s);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, ko) =>
    c.toBlob((b) => (b ? ok(b) : ko(new Error("Compressione non riuscita"))), "image/jpeg", qualita));
}

// ---------------------------------------------------------------- cambio password (clienti e personale)
function dialogPassword() {
  const chi = stato.ruolo === "clinica"
    ? esc(stato.utente.email)
    : `codice <span class="codice">${esc(stato.cliente?.codice || "")}</span>`;
  const d = apriDialog(`
    <div class="d-testa"><h3>🔑 Cambia password</h3><button class="chiudi" data-chiudi aria-label="Chiudi">×</button></div>
    <p class="tenue piccolo-t" style="margin:-.4rem 0 1rem">Account: ${chi}</p>
    <form id="f-password">
      <input type="text" autocomplete="username" value="${esc(stato.utente.email)}" style="display:none">
      <label>Password attuale<input id="p-attuale" type="password" autocomplete="current-password" required></label>
      <label>Nuova password<input id="p-nuova" type="password" autocomplete="new-password" minlength="8" required></label>
      <label>Ripeti la nuova password<input id="p-ripeti" type="password" autocomplete="new-password" minlength="8" required></label>
      <label class="spunta-filtro"><input type="checkbox" id="p-mostra"> Mostra le password</label>
      <p class="tenue piccolo-t" style="margin:0">Almeno 8 caratteri. Se la dimentichi, la clinica può dartene una nuova.</p>
      <p class="msg" id="msg-password"></p>
      <div class="d-azioni"><button type="button" class="btn" data-chiudi>Annulla</button>
        <button class="btn primario">Salva</button></div>
    </form>`);
  $$("[data-chiudi]", d).forEach((b) => (b.onclick = () => d.close()));
  $("#p-mostra", d).onchange = (e) =>
    $$("#p-attuale, #p-nuova, #p-ripeti", d).forEach((i) => (i.type = e.target.checked ? "text" : "password"));

  $("#f-password", d).onsubmit = async (e) => {
    e.preventDefault();
    const msg = $("#msg-password", d);
    const attuale = $("#p-attuale", d).value;
    const nuova = $("#p-nuova", d).value;
    if (nuova.length < 8) { msg.textContent = "La nuova password deve avere almeno 8 caratteri."; return; }
    if (nuova !== $("#p-ripeti", d).value) { msg.textContent = "Le due nuove password non sono uguali."; return; }
    if (nuova === attuale) { msg.textContent = "La nuova password è uguale a quella attuale."; return; }
    const btn = e.submitter; btn.disabled = true; btn.textContent = "Salvataggio…"; msg.textContent = "";
    const fine = (testo) => { msg.textContent = testo; btn.disabled = false; btn.textContent = "Salva"; };

    // Prima si controlla la password attuale
    const { error: e1 } = await sb.auth.signInWithPassword({ email: stato.utente.email, password: attuale });
    if (e1) return fine(e1.status === 429 ? "Troppi tentativi. Aspetta qualche minuto e riprova." : "La password attuale non è corretta.");

    const { error } = await sb.auth.updateUser({ password: nuova });
    if (error) {
      return fine(/different|same/i.test(error.message) ? "La nuova password è uguale a quella attuale."
        : /weak|short|characters/i.test(error.message) ? "Password troppo debole: allungala o aggiungi numeri e simboli."
        : "Non riuscito: " + error.message);
    }
    d.close();
    toast("Password cambiata");
  };
}

// Due pulsanti: fotocamera o galleria. Le foto scelte si sommano e si possono togliere.
function selettoreFoto(p, titolo = "Foto") {
  return `<div class="scegli-foto">
    <span class="etichetta">${esc(titolo)}</span>
    <div class="due-btn">
      <label class="btn" for="${p}-camera">📷 Scatta foto</label>
      <label class="btn" for="${p}-galleria"> Galleria</label>
    </div>
    <input id="${p}-camera" type="file" accept="image/*" capture="environment">
    <input id="${p}-galleria" type="file" accept="image/*" multiple>
    <div class="anteprime" id="${p}-anteprime"></div>
  </div>`;
}

function collegaSelettore(p) {
  const scelte = [];
  const disegna = () => {
    const box = $(`#${p}-anteprime`);
    box.innerHTML = scelte.map((f, i) => `<span class="ant">
      <img src="${URL.createObjectURL(f)}" alt="">
      <button type="button" class="togli" data-togli="${i}" aria-label="Togli questa foto">×</button></span>`).join("");
    $$("[data-togli]", box).forEach((b) => (b.onclick = () => { scelte.splice(+b.dataset.togli, 1); disegna(); }));
  };
  for (const id of [`${p}-camera`, `${p}-galleria`]) {
    const inp = $(`#${id}`);
    inp.onchange = () => { scelte.push(...inp.files); inp.value = ""; disegna(); };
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
    if (evento === "SIGNED_OUT") {
      Object.assign(stato, { utente: null, ruolo: null, cliente: null, nome: "", responsabile: false });
      router();
    }
  });
  window.addEventListener("hashchange", router);
  router();
}

async function caricaRuolo(user) {
  const { data: st } = await sb.from("staff").select("*").eq("user_id", user.id).maybeSingle();
  if (st) {
    Object.assign(stato, { utente: user, ruolo: "clinica", nome: st.nome, responsabile: st.ruolo === "responsabile" });
    cacheStaff = null;
    sincronizzaIscrizione();
    return true;
  }
  const { data: cl } = await sb.from("clienti").select("id, nome, codice").eq("user_id", user.id).maybeSingle();
  if (cl) {
    Object.assign(stato, { utente: user, ruolo: "cliente", cliente: cl });
    sincronizzaIscrizione();
    return true;
  }
  stato.msgLogin = "Questo account non è collegato a nessun cliente.";
  await sb.auth.signOut();
  return false;
}

async function router() {
  if (!stato.utente) return paginaLogin();
  const [, sezione, id] = (location.hash.slice(1) || "/").split("/");
  try {
    if (sezione === "animale" && id) return await paginaAnimale(id);
    if (sezione === "cliente" && id && stato.ruolo === "clinica") return await paginaCliente(id);
    if (sezione === "cartella" && id && stato.ruolo === "clinica") return await paginaCartella(id);
    if (sezione === "gestione" && stato.responsabile) return await paginaGestione();
    return stato.ruolo === "clinica" ? await paginaClienti() : await paginaMieiAnimali();
  } catch (e) {
    mostra(layout(`<div class="card errore">Qualcosa è andato storto: ${esc(e.message)}</div>
      <a class="btn" href="#/">Torna all'inizio</a>`));
  }
}

// ---------------------------------------------------------------- pagine
function paginaConfig() {
  app.innerHTML = `<main class="login"><div class="logo">🛠️</div><h1>Quasi pronto</h1>
    <div class="card" style="margin-top:1.5rem">
      <p>Il sito non è ancora collegato al database.</p>
      <p class="tenue">Apri <span class="codice">config.js</span> e inserisci l'indirizzo del progetto Supabase e la chiave anon (le trovi in Project Settings → API).</p>
    </div></main>`;
}

function paginaLogin() {
  app.innerHTML = `
    <main class="login">
      <div class="logo"><img src="logo.png" alt="Logo della clinica"></div>
      <h1>${esc(NOME_CLINICA)}</h1>
      <p class="sub">Galleria foto dei pazienti</p>
      <div class="tabs" role="tablist">
        <button class="tab attiva" data-tab="cliente" role="tab">Proprietario</button>
        <button class="tab" data-tab="clinica" role="tab">Clinica</button>
      </div>
      <form id="f-login" class="card" novalidate>
        <label><span id="l-user">Codice cliente</span>
          <input id="i-user" autocomplete="username" autocapitalize="characters" spellcheck="false" placeholder="Es. FIDO-482" required>
        </label>
        <label>Password
          <input id="i-pass" type="password" autocomplete="current-password" required>
        </label>
        <button class="btn primario pieno" type="submit">Entra</button>
        <p class="msg" id="msg">${esc(stato.msgLogin)}</p>
      </form>
      <p class="nota" id="nota">Codice e password te li consegna la clinica. Se li hai persi, chiedi una nuova password.</p>
      ${cardInstalla()}
    </main>`;
  collegaInstalla();
  stato.msgLogin = "";

  let tab = "cliente";
  const user = $("#i-user");
  $$(".tab").forEach((b) => (b.onclick = () => {
    tab = b.dataset.tab;
    $$(".tab").forEach((x) => x.classList.toggle("attiva", x === b));
    const clinica = tab === "clinica";
    $("#l-user").textContent = clinica ? "Email" : "Codice cliente";
    user.type = clinica ? "email" : "text";
    user.placeholder = clinica ? "nome@clinica.it" : "Es. FIDO-482";
    user.autocapitalize = clinica ? "off" : "characters";
    $("#nota").textContent = clinica
      ? "Accesso riservato al personale della clinica."
      : "Codice e password te li consegna la clinica. Se li hai persi, chiedi una nuova password.";
    $("#msg").textContent = "";
    user.focus();
  }));

  $("#f-login").onsubmit = async (e) => {
    e.preventDefault();
    const msg = $("#msg");
    const valore = user.value.trim();
    const password = $("#i-pass").value;
    if (!valore || !password) { msg.textContent = "Compila entrambi i campi."; return; }
    const emails = tab === "cliente"
      ? codiciPossibili(valore).map((c) => `${c.toLowerCase()}@${EMAIL_DOMINIO}`)
      : [valore];
    const btn = e.submitter || $("#f-login button");
    btn.disabled = true; btn.textContent = "Accesso…"; msg.textContent = "";
    let data, error;
    for (const email of emails) {
      ({ data, error } = await sb.auth.signInWithPassword({ email, password }));
      if (!error || error.status === 429) break;
    }
    if (error) {
      btn.disabled = false; btn.textContent = "Entra";
      msg.textContent = error.status === 429
        ? "Troppi tentativi. Aspetta qualche minuto e riprova."
        : tab === "cliente" ? "Codice o password non corretti." : "Email o password non corrette.";
      return;
    }
    if (await caricaRuolo(data.user)) { location.hash = "#/"; router(); }
  };
}

async function paginaClienti() {
  const { data: clienti, error } = await sb
    .from("clienti").select("id, nome, codice, telefono, animali(id, nome, specie, veterinario_id)").order("nome");
  if (error) throw error;

  mostra(layout(`
    ${cardInstalla()}${cardNotifiche()}
    <div class="riga-titolo"><h2>Clienti</h2>
      <button class="btn primario" id="b-nuovo">+ Nuovo cliente</button></div>
    <input id="cerca" class="cerca" type="search" placeholder="Cerca cliente, animale o codice…" aria-label="Cerca">
    <label class="spunta-filtro"><input type="checkbox" id="solo-miei"> Solo i miei pazienti</label>
    <ul class="lista" id="lista"></ul>`));

  const disegna = () => {
    const q = $("#cerca").value.trim().toLowerCase();
    const miei = $("#solo-miei").checked;
    const trovati = clienti
      .filter((c) => !miei || c.animali.some((a) => a.veterinario_id === stato.utente.id))
      .filter((c) => !q || [c.nome, c.codice, c.telefono, ...c.animali.map((a) => a.nome)]
        .some((v) => (v || "").toLowerCase().includes(q)));
    $("#lista").innerHTML = trovati.length ? trovati.map((c) => `
      <li><a class="voce" href="#/cliente/${c.id}">
        <span class="ico" aria-hidden="true">${c.animali.length ? icona(c.animali[0].specie) : "👤"}</span>
        <span class="info"><strong>${esc(c.nome)}</strong>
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
}

async function dialogNuovoCliente() {
  const staff = await elencoStaff();
  const d = apriDialog(`
    <div class="d-testa"><h3>Nuovo cliente</h3><button class="chiudi" data-chiudi aria-label="Chiudi">×</button></div>
    <form id="f-nuovo">
      <label>Nome e cognome del proprietario<input name="nome" required autocomplete="off"></label>
      <label>Telefono (facoltativo)<input name="telefono" type="tel" autocomplete="off" placeholder="Per inviare i dati su WhatsApp"></label>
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
      d.close();
      location.hash = `#/cliente/${r.cliente.id}`;
      mostraCredenziali(r.cliente, r.codice, r.password);
    } catch (err) {
      $("#msg-nuovo", d).textContent = err.message;
      btn.disabled = false; btn.textContent = "Crea e genera codice";
    }
  };
}

function mostraCredenziali(cliente, codice, password) {
  const sito = location.origin + location.pathname;
  const testo = `Ciao ${cliente.nome}! Ecco i tuoi dati per la galleria foto di ${NOME_CLINICA}:\n\n` +
    `Sito: ${sito}\nCodice cliente: ${codice}\nPassword: ${password}\n\n` +
    `Dopo il primo accesso puoi scegliere una password tua con il pulsante 🔑 in alto.`;
  let tel = (cliente.telefono || "").replace(/\D/g, "").replace(/^00/, "");
  if (tel && !tel.startsWith("39") && tel.length <= 10) tel = "39" + tel;
  const wa = `https://wa.me/${tel}?text=${encodeURIComponent(testo)}`;

  const d = apriDialog(`
    <div class="d-testa"><h3>Dati di accesso · ${esc(cliente.nome)}</h3><button class="chiudi" data-chiudi aria-label="Chiudi">×</button></div>
    <div class="credenziali">
      <div><span>Codice cliente</span><span class="codice">${esc(codice)}</span></div>
      <div><span>Password</span><span class="codice">${esc(password)}</span></div>
    </div>
    <p class="avviso">La password si vede solo adesso. Consegnala ora al cliente: se la perde, basterà generarne una nuova.</p>
    <div class="d-azioni">
      <button class="btn" id="b-copia">Copia</button>
      <button class="btn" id="b-stampa">Stampa</button>
      <a class="btn primario" href="${wa}" target="_blank" rel="noopener">Invia su WhatsApp</a>
    </div>`);
  $("#b-copia", d).onclick = async () => {
    try { await navigator.clipboard.writeText(testo); toast("Copiato"); } catch { toast("Copia non riuscita", true); }
  };
  $("#b-stampa", d).onclick = () => {
    const w = window.open("", "_blank");
    if (!w) return toast("Consenti le finestre pop-up per stampare", true);
    w.document.write(`<!doctype html><meta charset="utf-8"><title>Accesso galleria</title>
      <body style="font:18px/1.6 system-ui,sans-serif;padding:40px;max-width:600px">
      <h2>${esc(NOME_CLINICA)} · Galleria foto</h2><p>Gentile ${esc(cliente.nome)}, ecco i suoi dati di accesso:</p>
      <p>Sito: <b>${esc(sito)}</b><br>Codice cliente: <b style="font-family:monospace;font-size:22px">${esc(codice)}</b><br>
      Password: <b style="font-family:monospace;font-size:22px">${esc(password)}</b></p>
      <p style="color:#555">Dopo il primo accesso può scegliere una password sua con il pulsante 🔑 in alto.
      Se la perde, la clinica gliene darà una nuova.</p>
      <script>window.onload=()=>window.print()<\/script></body>`);
    w.document.close();
  };
}

async function paginaCliente(id) {
  const { data: c, error } = await sb
    .from("clienti").select("id, nome, codice, telefono, animali(id, nome, specie, razza, veterinario_id, foto(count))")
    .eq("id", id).maybeSingle();
  if (error) throw error;
  if (!c) throw new Error("Cliente non trovato");
  const staff = await elencoStaff();
  const nomeVet = (vid) => staff.find((s) => s.user_id === vid)?.nome;

  mostra(layout(`
    <div class="card">
      <div class="riga-titolo" style="margin-bottom:.4rem"><h2>${esc(c.nome)}</h2></div>
      <p class="tenue" style="margin:0 0 1rem">Codice <span class="codice">${esc(c.codice)}</span>${c.telefono ? ` · ${esc(c.telefono)}` : ""}</p>
      <div class="azioni">
        <button class="btn piccolo" id="b-reset">Nuova password</button>
        <button class="btn piccolo pericolo" id="b-elimina">Elimina cliente</button>
      </div>
    </div>
    <div class="riga-titolo"><h3>Animali</h3></div>
    <ul class="lista" style="margin-bottom:1rem">${c.animali.length ? c.animali.map((a) => `
      <li><a class="voce" href="#/animale/${a.id}">
        <span class="ico" aria-hidden="true">${icona(a.specie)}</span>
        <span class="info"><strong>${esc(a.nome)}</strong>
          <span>${esc([a.specie, a.razza].filter(Boolean).join(" · ") || "—")} · ${a.foto[0]?.count ?? 0} foto${a.veterinario_id ? ` · 🩺 ${esc(nomeVet(a.veterinario_id) || "")}` : ""}</span></span>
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

  $("#b-reset").onclick = async (e) => {
    if (!confirm(`Generare una nuova password per ${c.nome}? Quella vecchia smetterà di funzionare.`)) return;
    e.target.disabled = true;
    try {
      const r = await chiamaFunzione({ azione: "reset", cliente_id: c.id });
      mostraCredenziali(c, r.codice, r.password);
    } catch (err) { toast(err.message, true); }
    e.target.disabled = false;
  };

  $("#b-elimina").onclick = async (e) => {
    if (!confirm(`Eliminare ${c.nome}, tutti i suoi animali e tutte le foto?\n\nNon si può annullare.`)) return;
    e.target.disabled = true;
    try {
      await chiamaFunzione({ azione: "elimina", cliente_id: c.id });
      toast("Cliente eliminato");
      location.hash = "#/";
    } catch (err) { toast(err.message, true); e.target.disabled = false; }
  };
}

// ---------------------------------------------------------------- gestione personale
async function paginaGestione() {
  const { data: staff, error } = await sb
    .from("staff").select("user_id, nome, email, ruolo").order("ruolo").order("nome");
  if (error) throw error;
  const io = stato.utente.id;

  mostra(layout(`
    <div class="riga-titolo"><h2>Personale della clinica</h2></div>
    <ul class="lista" style="margin-bottom:1rem">${staff.map((s) => `
      <li class="voce" style="flex-wrap:wrap">
        <span class="ico" aria-hidden="true">${s.ruolo === "responsabile" ? "⭐" : "🩺"}</span>
        <span class="info"><strong>${esc(s.nome || "—")}${s.user_id === io ? " (tu)" : ""}</strong>
          <span>${esc(s.email || "")} · ${s.ruolo === "responsabile" ? "Responsabile" : "Veterinario"}</span></span>
        ${s.user_id === io ? "" : `<span class="azioni">
          <button class="btn piccolo" data-reset="${s.user_id}">Nuova password</button>
          <button class="btn piccolo pericolo" data-rimuovi="${s.user_id}">Rimuovi</button></span>`}
      </li>`).join("")}</ul>

    <form class="card" id="f-staff">
      <h3 style="margin-bottom:.8rem">Aggiungi veterinario</h3>
      <label>Nome<input name="nome" required autocomplete="off" placeholder="Es. Dott.ssa Bianchi"></label>
      <label>Email<input name="email" type="email" required autocomplete="off" placeholder="Servirà per entrare"></label>
      <label>Ruolo<select name="ruolo">
        <option value="veterinario">Veterinario — crea clienti e carica foto</option>
        <option value="responsabile">Responsabile — anche gestione del personale</option>
      </select></label>
      <p class="msg" id="msg-staff"></p>
      <button class="btn primario">Crea account</button>
    </form>`));

  $("#f-staff").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const btn = e.submitter;
    btn.disabled = true; btn.textContent = "Creazione…"; $("#msg-staff").textContent = "";
    try {
      const r = await chiamaFunzione({
        azione: "crea_staff", nome: f.get("nome").trim(), email: f.get("email").trim(), ruolo: f.get("ruolo"),
      });
      await paginaGestione();
      mostraCredenzialiStaff(r);
    } catch (err) {
      $("#msg-staff").textContent = err.message;
      btn.disabled = false; btn.textContent = "Crea account";
    }
  };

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
    if (!confirm(`Rimuovere l'account di ${s.nome}? Non potrà più entrare. Le foto che ha caricato restano.`)) return;
    b.disabled = true;
    try {
      await chiamaFunzione({ azione: "elimina_staff", user_id: s.user_id });
      toast("Account rimosso");
      paginaGestione();
    } catch (err) { toast(err.message, true); b.disabled = false; }
  }));
}

function mostraCredenzialiStaff({ nome, email, password }) {
  const sito = location.origin + location.pathname;
  const testo = `Ciao ${nome}! Ecco il tuo accesso all'area clinica della galleria foto di ${NOME_CLINICA}:\n\n` +
    `Sito: ${sito}\nScheda: Clinica\nEmail: ${email}\nPassword: ${password}\n\n` +
    `Dopo il primo accesso puoi scegliere una password tua con il pulsante 🔑 in alto.`;
  const d = apriDialog(`
    <div class="d-testa"><h3>Accesso · ${esc(nome)}</h3><button class="chiudi" data-chiudi aria-label="Chiudi">×</button></div>
    <div class="credenziali">
      <div><span>Email</span><span class="codice" style="font-size:1rem">${esc(email)}</span></div>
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
    <div class="riga-titolo"><h2>I tuoi animali</h2></div>
    <ul class="lista">${animali.length ? animali.map((a) => `
      <li><a class="voce" href="#/animale/${a.id}">
        <span class="ico" aria-hidden="true">${icona(a.specie)}</span>
        <span class="info"><strong>${esc(a.nome)}</strong>
          <span>${a.foto[0]?.count ?? 0} foto</span></span>
        <span class="freccia">›</span></a></li>`).join("")
      : `<li class="vuoto">La clinica non ha ancora aggiunto i tuoi animali.</li>`}</ul>`));
}

async function paginaAnimale(id) {
  const { data: an, error } = await sb
    .from("animali").select("id, nome, specie, razza, cliente_id, veterinario_id, clienti(nome)").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!an) throw new Error("Animale non trovato");
  const staff = stato.ruolo === "clinica" ? await elencoStaff() : [];
  const { data: foto, error: e2 } = await sb
    .from("foto").select("*").eq("animale_id", id)
    .order("data_foto", { ascending: false }).order("creato_il", { ascending: false });
  if (e2) throw e2;
  const url = await urlFirmati(foto.map((f) => f.percorso));
  const primo = foto.length ? foto.reduce((m, f) => (f.data_foto < m ? f.data_foto : m), foto[0].data_foto) : null;
  const clinica = stato.ruolo === "clinica";
  const mia = (f) => clinica || f.caricata_da === stato.utente.id;

  mostra(layout(`
    ${cardInstalla()}${clinica ? "" : cardNotifiche()}
    <div class="card testata-animale">
      <span class="ico" aria-hidden="true">${icona(an.specie)}</span>
      <div><h2>${esc(an.nome)}</h2>
        <span class="tenue piccolo-t">${esc([an.specie, an.razza].filter(Boolean).join(" · "))}${clinica && an.clienti ? ` · ${esc(an.clienti.nome)}` : ""}</span></div>
    </div>
    ${clinica ? schedeAnimale(id, "galleria") : ""}
    ${clinica ? `<div class="card"><label style="margin:0">Veterinario di riferimento
      <select id="sel-vet">${opzioniVeterinari(staff, an.veterinario_id)}</select></label>
      <p class="tenue piccolo-t" style="margin:.4rem 0 0">Riceve l'avviso quando il proprietario carica una foto. Se non c'è nessuno, l'avviso va ai responsabili.</p></div>` : ""}

    <form class="card" id="f-foto">
      <h3 style="margin-bottom:.8rem">Aggiungi foto</h3>
      ${selettoreFoto("g")}
      <p class="consiglio">📏 Consiglio: metti una moneta o un righello accanto alla ferita, con la stessa luce e la stessa distanza ogni volta. Così il confronto tra le foto è affidabile.</p>
      <label>Data della foto<input id="i-data" type="date" value="${oggi()}" max="${oggi()}" required></label>
      <label>Note e dettagli (facoltativo)<textarea id="i-note" placeholder="Es. arrossamento ridotto, punti tolti, medicazione cambiata…"></textarea></label>
      <button class="btn primario pieno" id="b-carica">Carica</button>
    </form>

    <div class="riga-titolo"><h3>Andamento · ${foto.length} foto</h3>
      ${foto.length >= 2 ? `<button class="btn piccolo" id="b-confronta">Confronta due foto</button>` : ""}</div>
    <div id="galleria">
      <div class="barra-confronto">Tocca due foto da confrontare</div>
      <div class="timeline">${foto.length ? foto.map((f, i) => `
        <article class="foto-card" data-i="${i}">
          <span class="spunta" aria-hidden="true">✓</span>
          ${url[f.percorso] ? `<img src="${url[f.percorso]}" alt="Foto del ${fmtData(f.data_foto)}" loading="lazy">` : `<p class="vuoto">Immagine non disponibile</p>`}
          <div class="foto-corpo">
            <div class="foto-riga">
              <strong>${fmtData(f.data_foto)}</strong>
              <span class="giorno">Giorno ${giorniTra(primo, f.data_foto)}</span>
              <span class="badge ${f.autore_ruolo === "clinica" ? "clinica" : "proprietario"}">${f.autore_ruolo === "clinica" ? "Clinica" : "Proprietario"}</span>
            </div>
            ${f.note ? `<p class="foto-note">${esc(f.note)}</p>` : ""}
            ${mia(f) ? `<div class="azioni" style="margin-top:.7rem"><button class="btn piccolo pericolo" data-elimina="${i}">Elimina</button></div>` : ""}
          </div>
        </article>`).join("")
      : `<div class="vuoto card">Nessuna foto ancora. Carica la prima qui sopra.</div>`}</div>
    </div>
    ${clinica ? `<div style="margin-top:2rem"><button class="btn pericolo piccolo" id="b-elimina-animale">Elimina ${esc(an.nome)} e le sue foto</button></div>` : ""}
  `, clinica ? `#/cliente/${an.cliente_id}` : "#/"));

  const sv = $("#sel-vet");
  if (sv) sv.onchange = async () => {
    sv.disabled = true;
    const { error } = await sb.from("animali").update({ veterinario_id: sv.value || null }).eq("id", id);
    sv.disabled = false;
    if (error) { toast(error.message, true); return; }
    toast(sv.value ? "Veterinario assegnato" : "Nessun veterinario assegnato");
  };

  // scelta foto: fotocamera o galleria
  const fotoScelte = collegaSelettore("g");

  // caricamento
  $("#f-foto").onsubmit = async (e) => {
    e.preventDefault();
    const files = [...fotoScelte()];
    if (!files.length) return toast("Scegli almeno una foto", true);
    const data = $("#i-data").value || oggi();
    const note = $("#i-note").value.trim() || null;
    const btn = $("#b-carica");
    btn.disabled = true;
    let ok = 0;
    let ultima = null;
    for (const [n, file] of files.entries()) {
      btn.textContent = `Caricamento ${n + 1} di ${files.length}…`;
      try {
        const blob = await comprimi(file);
        const percorso = `${id}/${crypto.randomUUID()}.jpg`;
        const { error: eu } = await sb.storage.from(BUCKET).upload(percorso, blob, { contentType: "image/jpeg" });
        if (eu) throw eu;
        const { data: nuova, error: ei } = await sb.from("foto")
          .insert({ animale_id: id, percorso, data_foto: data, note }).select("id").single();
        if (ei) { await sb.storage.from(BUCKET).remove([percorso]); throw ei; }
        ultima = nuova.id;
        ok++;
      } catch (err) {
        toast(`Errore su ${file.name}: ${err.message}`, true);
      }
    }
    if (ok) {
      toast(ok === 1 ? "Foto caricata" : `${ok} foto caricate`);
      avvisa(ultima, ok);
      paginaAnimale(id);
    }
    else { btn.disabled = false; btn.textContent = "Carica"; }
  };

  // elimina foto
  $$("[data-elimina]").forEach((b) => (b.onclick = async (e) => {
    e.stopPropagation();
    const f = foto[+b.dataset.elimina];
    if (!confirm(`Eliminare la foto del ${fmtData(f.data_foto)}?`)) return;
    b.disabled = true;
    const { error } = await sb.from("foto").delete().eq("id", f.id);
    if (error) { toast(error.message, true); b.disabled = false; return; }
    await sb.storage.from(BUCKET).remove([f.percorso]);
    toast("Foto eliminata");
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
    if (b) { b.classList.remove("attivo"); b.textContent = "Confronta due foto"; }
  };
  const bc = $("#b-confronta");
  if (bc) bc.onclick = () => {
    if (confronto) return azzera();
    confronto = true;
    galleria.classList.add("confronto-attivo");
    bc.classList.add("attivo"); bc.textContent = "Annulla confronto";
  };

  $$(".foto-card img", galleria).forEach((img) => (img.onclick = () => {
    const card = img.closest(".foto-card");
    const i = +card.dataset.i;
    const f = foto[i];
    if (!confronto) {
      apriDialog(`
        <div class="d-testa"><h3>${fmtData(f.data_foto)} · giorno ${giorniTra(primo, f.data_foto)}</h3>
          <button class="chiudi" data-chiudi aria-label="Chiudi">×</button></div>
        <div class="zoom"><img src="${img.src}" alt=""></div>
        ${f.note ? `<p class="foto-note">${esc(f.note)}</p>` : ""}`, true);
      return;
    }
    if (scelte.includes(i)) { scelte = scelte.filter((x) => x !== i); card.classList.remove("selez"); return; }
    scelte.push(i); card.classList.add("selez");
    if (scelte.length === 2) {
      const [a, b] = scelte.map((x) => foto[x]).sort((x, y) => (x.data_foto < y.data_foto ? -1 : 1));
      const diff = giorniTra(a.data_foto, b.data_foto);
      apriDialog(`
        <div class="d-testa"><h3>Confronto · ${diff === 0 ? "stesso giorno" : `${diff} ${diff === 1 ? "giorno" : "giorni"} di distanza`}</h3>
          <button class="chiudi" data-chiudi aria-label="Chiudi">×</button></div>
        <div class="confronto">
          ${[a, b].map((f) => `<figure><img src="${url[f.percorso]}" alt="">
            <figcaption><strong>${fmtData(f.data_foto)}</strong> · giorno ${giorniTra(primo, f.data_foto)}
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
    const percorsi = foto.map((f) => f.percorso);
    for (let i = 0; i < percorsi.length; i += 100) await sb.storage.from(BUCKET).remove(percorsi.slice(i, i + 100));
    // anche i file della cartella chirurgica
    const { data: voci } = await sb.from("cartella_privata").select("percorsi").eq("animale_id", id);
    const privati = (voci || []).flatMap((v) => v.percorsi || []);
    for (let i = 0; i < privati.length; i += 100) await sb.storage.from(BUCKET_CARTELLA).remove(privati.slice(i, i + 100));
    const { error } = await sb.from("animali").delete().eq("id", id);
    if (error) { toast(error.message, true); ba.disabled = false; return; }
    toast(`${an.nome} eliminato`);
    location.hash = `#/cliente/${an.cliente_id}`;
  };
}

// ---------------------------------------------------------------- cartella chirurgica (solo personale)
function schedeAnimale(id, attiva) {
  return `<nav class="interruttore" aria-label="Sezioni del paziente">
    <a href="#/animale/${id}" class="${attiva === "galleria" ? "attiva" : ""}">📷 Galleria condivisa</a>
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
      <span class="ico" aria-hidden="true">${icona(an.specie)}</span>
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
      ${selettoreFoto("v", "Foto (facoltative)")}
      <button class="btn primario pieno" id="b-salva-voce">Salva nella cartella</button>
    </form>

    <div class="riga-titolo"><h3>Cartella · ${voci.length} ${voci.length === 1 ? "voce" : "voci"}</h3></div>
    <div class="timeline">${voci.length ? voci.map((v, i) => `
      <article class="card voce-cartella">
        <div class="foto-riga">
          <strong>${fmtData(v.data_voce)}</strong>
          <span class="badge privata">🩺 ${esc(nomeStaff(v.autore))}</span>
        </div>
        ${v.nota ? `<p class="foto-note">${esc(v.nota)}</p>` : ""}
        ${v.percorsi?.length ? `<div class="miniature">${v.percorsi.map((p) => url[p]
          ? `<img src="${url[p]}" alt="Foto del ${fmtData(v.data_voce)}" loading="lazy" data-voce="${i}">`
          : `<span class="tenue piccolo-t">Immagine non disponibile</span>`).join("")}</div>` : ""}
        ${puoEliminare(v) ? `<div class="azioni" style="margin-top:.7rem"><button class="btn piccolo pericolo" data-elimina-voce="${i}">Elimina</button></div>` : ""}
      </article>`).join("")
    : `<div class="vuoto card">Nessuna voce ancora. Aggiungi la prima qui sopra.</div>`}</div>
  `, `#/cliente/${an.cliente_id}`));

  const fotoScelte = collegaSelettore("v");

  $("#f-voce").onsubmit = async (e) => {
    e.preventDefault();
    const files = [...fotoScelte()];
    const nota = $("#v-nota").value.trim() || null;
    if (!nota && !files.length) return toast("Scrivi una nota o scegli almeno una foto", true);
    const btn = $("#b-salva-voce");
    btn.disabled = true;
    const percorsi = [];
    for (const [n, file] of files.entries()) {
      btn.textContent = `Caricamento ${n + 1} di ${files.length}…`;
      try {
        const blob = await comprimi(file);
        const percorso = `${id}/${crypto.randomUUID()}.jpg`;
        const { error: eu } = await sb.storage.from(BUCKET_CARTELLA).upload(percorso, blob, { contentType: "image/jpeg" });
        if (eu) throw eu;
        percorsi.push(percorso);
      } catch (err) {
        toast(`Errore su ${file.name}: ${err.message}`, true);
      }
    }
    if (files.length && !percorsi.length && !nota) { btn.disabled = false; btn.textContent = "Salva nella cartella"; return; }
    btn.textContent = "Salvataggio…";
    const { error: ei } = await sb.from("cartella_privata")
      .insert({ animale_id: id, data_voce: $("#v-data").value || oggi(), nota, percorsi });
    if (ei) {
      if (percorsi.length) await sb.storage.from(BUCKET_CARTELLA).remove(percorsi);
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
    if (v.percorsi?.length) await sb.storage.from(BUCKET_CARTELLA).remove(v.percorsi);
    toast("Voce eliminata");
    paginaCartella(id);
  }));

  $$(".miniature img").forEach((img) => (img.onclick = () => {
    const v = voci[+img.dataset.voce];
    apriDialog(`
      <div class="d-testa"><h3>${fmtData(v.data_voce)} · 🔒 Cartella chirurgica</h3>
        <button class="chiudi" data-chiudi aria-label="Chiudi">×</button></div>
      <div class="zoom"><img src="${img.src}" alt=""></div>
      ${v.nota ? `<p class="foto-note">${esc(v.nota)}</p>` : ""}`, true);
  }));
}

avvio();
