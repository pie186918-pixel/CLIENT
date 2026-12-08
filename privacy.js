// =====================================================================
// Informativa privacy mostrata ai clienti (italiano e inglese).
// Se cambi il testo, aggiorna anche la data qui sotto.
// =====================================================================

export const PRIVACY = {
  aggiornata: { it: "8 dicembre 2026", en: "8 December 2026" },
  mesi: 12, // per quanto si tengono i dati dopo l'ultima attività
};

export function testoPrivacy(lingua) {
  const p = PRIVACY;
  if (lingua === "en") {
    return `
      <h4>What data</h4>
      <p>Your name and phone number, your username, the photos and videos of your pet with date, time and notes,
      the vet's replies and drawings, and the technical data needed to log in and, if you turn them on, to send notifications.</p>
      <h4>Why</h4>
      <p>To follow your pet's healing over time and let the vet talk to you about it, as part of the veterinary care you asked for.
      Your data is not used for advertising and is not given or sold to anyone.</p>
      <h4>Who can see it</h4>
      <p>Only you and the vets who use the gallery. Other clients cannot see anything of yours.</p>
      <h4>Where it is kept</h4>
      <p>Data, photos and videos are stored on servers in Europe by two services that keep them for us: Supabase and Backblaze.
      Photos and videos are private: they can only be opened with temporary links, by people who are allowed to see them.
      The website is published through GitHub Pages.</p>
      <h4>Notifications</h4>
      <p>If you turn them on, the message (for example "New photo of Fido") goes through your phone's notification service
      (Apple, Google or Mozilla). You can turn them off at any time from your phone's settings.</p>
      <h4>On your phone</h4>
      <p>The website only saves on your phone what it needs to keep you logged in and your choices (language, background, text size).
      No advertising or tracking cookies.</p>
      <h4>How long</h4>
      <p>Data, photos and videos are kept for ${p.mesi} months after your last activity (last login or last photo), then they are deleted.
      They can be deleted earlier if you ask.</p>
      <h4>A tip</h4>
      <p>Photograph only your pet: avoid people, documents or other personal details in the picture.</p>
      <h4>Your rights</h4>
      <p>You can ask to see, correct or delete your data, photos and videos, to receive a copy, to limit their use or to object to it:
      just ask the vet who is treating your pet. You can also file a complaint with the Italian Data Protection Authority
      (Garante per la protezione dei dati personali, garanteprivacy.it).</p>
      <p class="tenue piccolo-t">Last updated: ${p.aggiornata.en}</p>`;
  }
  return `
    <h4>Quali dati</h4>
    <p>Il tuo nome e il telefono, il nome utente, le foto e i video del tuo animale con data, ora e note,
    le risposte e i disegni del veterinario, e i dati tecnici necessari per l'accesso e, se le attivi, per le notifiche.</p>
    <h4>Perché</h4>
    <p>Per seguire nel tempo la guarigione del tuo animale e permettere al veterinario di comunicare con te su questo,
    nell'ambito delle cure veterinarie che hai richiesto. I dati non sono usati per pubblicità e non sono ceduti né venduti a nessuno.</p>
    <h4>Chi li vede</h4>
    <p>Solo tu e i veterinari che usano la galleria. Gli altri clienti non vedono niente di tuo.</p>
    <h4>Dove sono conservati</h4>
    <p>Dati, foto e video sono conservati su server in Europa da due servizi che li custodiscono per noi: Supabase e Backblaze.
    Foto e video sono privati: si aprono solo con link temporanei, da chi ha il permesso di vederli.
    Il sito è pubblicato tramite GitHub Pages.</p>
    <h4>Notifiche</h4>
    <p>Se le attivi, il messaggio (per esempio "Nuova foto di Fido") passa dal servizio di notifiche del tuo telefono
    (Apple, Google o Mozilla). Puoi disattivarle quando vuoi dalle impostazioni del telefono.</p>
    <h4>Sul tuo telefono</h4>
    <p>Il sito salva sul telefono solo ciò che serve per tenerti collegato e le tue scelte (lingua, sfondo, grandezza del testo).
    Nessun cookie pubblicitario o di tracciamento.</p>
    <h4>Per quanto tempo</h4>
    <p>Dati, foto e video si tengono per ${p.mesi} mesi dall'ultima attività (ultimo accesso o ultima foto), poi vengono cancellati.
    Si possono cancellare prima, se lo chiedi.</p>
    <h4>Un consiglio</h4>
    <p>Fotografa solo l'animale, evitando persone, documenti o altri dettagli personali.</p>
    <h4>I tuoi diritti</h4>
    <p>Puoi chiedere di vedere, correggere o cancellare i tuoi dati, le foto e i video, di riceverne una copia, di limitarne l'uso
    o di opporti: basta chiederlo al veterinario che segue il tuo animale. Puoi anche fare reclamo al Garante per la protezione
    dei dati personali (garanteprivacy.it).</p>
    <p class="tenue piccolo-t">Ultimo aggiornamento: ${p.aggiornata.it}</p>`;
}
