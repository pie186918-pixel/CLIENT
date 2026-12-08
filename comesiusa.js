// =====================================================================
// Guida "Come si usa" per i proprietari (italiano e inglese).
// Si apre dal pulsante nella pagina di accesso e in fondo alle pagine del cliente.
// ic = funzione delle icone di app.js, passata da fuori.
// =====================================================================

export function testoComeSiUsa(lingua, ic) {
  const passo = (n, icona, titolo, corpo) => `
    <section class="passo-guida">
      <div class="num-guida" aria-hidden="true">${n}</div>
      <div class="corpo-guida">
        <h4>${icona ? `<span class="ico-guida">${ic(icona)}</span>` : ""}${titolo}</h4>
        ${corpo}
      </div>
    </section>`;

  if (lingua === "en") {
    return `
      ${passo(1, "lucchetto", "Log in", `
        <p>Type the <b>client code</b> (for example FIDO-482) and the <b>password</b> from the message your vet sent you, then tap <b>Log in</b>.</p>
        <p class="tenue piccolo-t">Lost them? Ask your vet for a new password.</p>`)}
      ${passo(2, "telefono", "Put it on your phone", `
        <p><b>iPhone</b> (Safari): tap <b>Share</b> <span class="tasto-guida">⬆︎</span>, then <b>Add to Home Screen</b>.</p>
        <p><b>Android</b> (Chrome): tap the menu <span class="tasto-guida">⋮</span>, then <b>Install app</b>.</p>
        <p class="tenue piccolo-t">From then on, open the gallery from its icon: you'll also get a notification when the vet replies.</p>`)}
      ${passo(3, "camera", "Take a photo", `
        <p>Open your pet and, under <b>Add photos</b>, tap <b>Photo</b>, <b>Video</b> (up to 5 seconds) or <b>Gallery</b>. Then tap <b>Upload</b>.</p>
        <p class="tenue piccolo-t">Tip: same light and same distance every time, with a coin next to the wound.</p>`)}
      ${passo(4, "stetoscopio", "Read the vet's reply", `
        <p>The reply appears under the photo, as <b>Reply from the clinic</b>. The vet may also draw on the photo or ask you for a new one.</p>`)}
      ${passo(5, "persona", "Change your password", `
        <p>Tap the <b>Account</b> button <span class="ico-guida">${ic("persona")}</span> at the top to choose your own password, your language and the text size.</p>`)}
      <div class="urgente-guida">${ic("allerta")}
        <p><b>If your pet is unwell, call the vet.</b> Photos are not looked at right away.</p></div>`;
  }
  return `
    ${passo(1, "lucchetto", "Entra", `
      <p>Scrivi il <b>codice cliente</b> (per esempio FIDO-482) e la <b>password</b> che trovi nel messaggio del veterinario, poi tocca <b>Entra</b>.</p>
      <p class="tenue piccolo-t">Non li trovi più? Chiedi al veterinario una nuova password.</p>`)}
    ${passo(2, "telefono", "Mettila sul telefono", `
      <p><b>iPhone</b> (Safari): tocca <b>Condividi</b> <span class="tasto-guida">⬆︎</span>, poi <b>Aggiungi alla schermata Home</b>.</p>
      <p><b>Android</b> (Chrome): tocca il menu <span class="tasto-guida">⋮</span>, poi <b>Installa app</b>.</p>
      <p class="tenue piccolo-t">Da quel momento apri la galleria dalla sua icona: così ti arriva anche l'avviso quando il veterinario risponde.</p>`)}
    ${passo(3, "camera", "Fai una foto", `
      <p>Apri il tuo animale e, in <b>Aggiungi foto</b>, tocca <b>Foto</b>, <b>Video</b> (fino a 5 secondi) o <b>Galleria</b>. Poi tocca <b>Carica</b>.</p>
      <p class="tenue piccolo-t">Consiglio: stessa luce e stessa distanza ogni volta, con una moneta accanto alla ferita.</p>`)}
    ${passo(4, "stetoscopio", "Leggi la risposta", `
      <p>La risposta compare sotto la foto, come <b>Risposta della clinica</b>. Il veterinario può anche disegnare sulla foto o chiederti di farne una nuova.</p>`)}
    ${passo(5, "persona", "Cambia la password", `
      <p>Tocca il pulsante <b>Account</b> <span class="ico-guida">${ic("persona")}</span> in alto per scegliere la tua password, la lingua e la grandezza del testo.</p>`)}
    <div class="urgente-guida">${ic("allerta")}
      <p><b>Se il tuo animale sta male, chiama il veterinario.</b> Le foto non vengono guardate subito.</p></div>`;
}
