// =====================================================================
// Informativa privacy mostrata ai clienti (italiano e inglese).
// BOZZA: la clinica deve completare le parti tra [parentesi quadre]
// e far controllare il testo da chi segue la sua privacy.
// =====================================================================

// Da completare a cura della clinica
export const PRIVACY = {
  titolare: "[Ragione sociale e indirizzo della clinica]",
  contatto: "[Email o telefono della clinica per le richieste sulla privacy]",
  conservazione_it: "[Per quanto tempo la clinica conserva foto e dati, es. per tutta la durata delle cure e poi per X anni]",
  conservazione_en: "[How long the clinic keeps photos and data, e.g. for the whole treatment and then X years]",
  aggiornata: "6 dicembre 2026",
};

const ph = (t) => (t.startsWith("[") ? `<span class="da-completare">${t}</span>` : t);

export function testoPrivacy(lingua, nomeClinica) {
  const p = PRIVACY;
  if (lingua === "en") {
    return `
      <h4>Who handles your data</h4>
      <p>${ph(p.titolare)} (${nomeClinica}) is the data controller. For questions or requests: ${ph(p.contatto)}.</p>
      <h4>What data</h4>
      <p>Your name and phone number given to the clinic, your client code, the photos of your pet with dates and notes,
      the clinic's replies and drawings, and the technical data needed to log in and, if you turn them on, to send notifications.</p>
      <h4>Why</h4>
      <p>To follow your pet's healing over time and let the clinic talk to you about it, as part of the veterinary care you asked for.
      Your data is not used for advertising and is not given to anyone else.</p>
      <h4>Who can see it</h4>
      <p>Only you and the clinic's staff. Other clients cannot see anything of yours.</p>
      <h4>Where it is kept</h4>
      <p>Data and photos are stored on servers in Europe by Supabase, which handles them on behalf of the clinic.
      The website itself is published through GitHub Pages.</p>
      <h4>How long</h4>
      <p>${ph(p.conservazione_en)}</p>
      <h4>A tip</h4>
      <p>Photograph only your pet: avoid people, documents or other personal details in the picture.</p>
      <h4>Your rights</h4>
      <p>You can ask the clinic to see, correct or delete your data and photos, to limit their use or to object to it.
      You can also complain to the Italian Data Protection Authority (garanteprivacy.it).</p>
      <p class="tenue piccolo-t">Last updated: ${p.aggiornata}</p>`;
  }
  return `
    <h4>Chi tratta i dati</h4>
    <p>Il titolare del trattamento è ${ph(p.titolare)} (${nomeClinica}). Per domande o richieste: ${ph(p.contatto)}.</p>
    <h4>Quali dati</h4>
    <p>Il nome e il telefono che hai dato alla clinica, il codice cliente, le foto del tuo animale con date e note,
    le risposte e i disegni della clinica, e i dati tecnici necessari per l'accesso e, se le attivi, per le notifiche.</p>
    <h4>Perché</h4>
    <p>Per seguire nel tempo la guarigione del tuo animale e permettere alla clinica di comunicare con te su questo,
    nell'ambito delle cure veterinarie che hai richiesto. I dati non sono usati per pubblicità e non sono ceduti ad altri.</p>
    <h4>Chi li vede</h4>
    <p>Solo tu e il personale della clinica. Gli altri clienti non vedono niente di tuo.</p>
    <h4>Dove sono conservati</h4>
    <p>Dati e foto sono conservati su server in Europa dal servizio Supabase, che li gestisce per conto della clinica.
    Il sito è pubblicato tramite GitHub Pages.</p>
    <h4>Per quanto tempo</h4>
    <p>${ph(p.conservazione_it)}</p>
    <h4>Un consiglio</h4>
    <p>Fotografa solo l'animale, evitando persone, documenti o altri dettagli personali.</p>
    <h4>I tuoi diritti</h4>
    <p>Puoi chiedere alla clinica di vedere, correggere o cancellare i tuoi dati e le foto, di limitarne l'uso o di opporti.
    Puoi anche presentare reclamo al Garante per la protezione dei dati personali (garanteprivacy.it).</p>
    <p class="tenue piccolo-t">Ultimo aggiornamento: ${p.aggiornata}</p>`;
}
