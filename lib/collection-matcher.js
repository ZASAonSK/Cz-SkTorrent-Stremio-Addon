const { odstranDiakritiku } = require("./common");

// Čísla neskorších dielov. "i", "v" a "x" zámerne chýbajú (bežné slová/
// rímske číslice v cudzích názvoch), rovnako ako v movie-matcher.js.
const RIMSKY_DIEL = { ii: 2, iii: 3, iv: 4, vi: 6, vii: 7, viii: 8, ix: 9 };

function bezDiakritiky(s) {
  return odstranDiakritiku(String(s || ""));
}

function normalizujMedzery(s) {
  return String(s || "").replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
}

// Vytvorí vyhľadávací základ názvu série: bez diakritiky, bez koncových
// slov typu "Kolekce"/"Collection" a bez okrajových oddeľovačov.
function ocistiZaklad(raw) {
  let s = normalizujMedzery(bezDiakritiky(raw));
  if (!s) return "";

  const koncoveSlova = /(?:^|\s)(?:kolekce|kolekcia|kolekcija|collection|colection|saga|serie|seria|trilogie|trilogia|trilogy|quadrilogy|anthology|antologia|franchise|franchisa|filmova serie|filmova sada|filmu|filmov|films?|movies?|pack|balik|balicek|sada|boxset|box sada)\.?\s*$/i;
  let pred;
  do {
    pred = s;
    s = s.replace(koncoveSlova, "").trim();
  } while (s !== pred);

  s = s.replace(/^[\s\-–—_.,:|/]+|[\s\-–—_.,:|/]+$/g, "").trim();
  return s;
}

// "Rychle a zbesile 2" → { diel: 2, zaklad: "Rychle a zbesile" }
// "Kmotr II" → { diel: 2, zaklad: "Kmotr" }
// "2 Fast 2 Furious" → { diel: null, zaklad: null } (číslo nie je na konci)
function vytiahniDielZNazvu(raw) {
  const s = normalizujMedzery(bezDiakritiky(raw)).replace(/\([^)]*\)/g, "").trim();
  if (!s) return { diel: null, zaklad: null };

  let m = s.match(/^(.*\S)\s+(\d{1,2})$/);
  if (m) {
    const n = parseInt(m[2], 10);
    if (n >= 2 && n <= 20 && m[1].trim()) {
      return { diel: n, zaklad: bezKoncovehoDielu(m[1]) || m[1].trim() };
    }
  }

  m = s.match(/^(.*\S)\s+(ii|iii|iv|vi|vii|viii|ix)$/i);
  if (m) {
    const n = RIMSKY_DIEL[m[2].toLowerCase()];
    if (n && m[1].trim()) {
      return { diel: n, zaklad: bezKoncovehoDielu(m[1]) || m[1].trim() };
    }
  }

  return { diel: null, zaklad: null };
}

// "The Godfather Part II" -> základ "The Godfather", nie "The Godfather Part".
function bezKoncovehoDielu(zaklad) {
  return String(zaklad || "").replace(/\s+(?:part|cast|chapter|episode)$/i, "").trim();
}

function maDiakritiku(raw) {
  const s = String(raw || "");
  return s !== odstranDiakritiku(s);
}

// Zistí číslo dielu (ideálne z TMDB kolekcie, inak z názvu) a zostaví
// kandidátske základy názvu série pre SKTorrent (bez diakritiky).
function zistiDielAFranchise(collection, meta, nazvy = []) {
  let diel = null;
  const zKolekcie = Number(collection?.partNumber);
  if (Number.isInteger(zKolekcie) && zKolekcie >= 2 && zKolekcie <= 99) {
    diel = zKolekcie;
  }

  const tituly = [meta?.titleCz, meta?.titleOriginal, ...(Array.isArray(nazvy) ? nazvy : [])]
    .filter(Boolean);

  if (!diel) {
    for (const t of tituly) {
      const p = vytiahniDielZNazvu(t);
      if (p.diel) {
        diel = p.diel;
        break;
      }
    }
  }

  if (!diel || diel < 2) {
    return { diel: diel || null, zakladneNazvy: [] };
  }

  const kandidati = [];
  const pridaj = (raw, priorita) => {
    const text = ocistiZaklad(raw);
    if (!text || /^\d+$/.test(text)) return;
    const kluc = text.toLowerCase();
    kandidati.push({ text, priorita, poradie: kandidati.length, kluc });
  };

  // 1. Základ odvodený z názvu, ktorý nesie číslo dielu. České/slovenské
  //    názvy (často s diakritikou) majú prednosť pred anglickými.
  const zdroje = [
    { t: meta?.titleCz, priorita: 0 },
    ...tituly.map(t => ({
      t,
      priorita: maDiakritiku(t) ? 1 : 3
    }))
  ];
  for (const { t, priorita } of zdroje) {
    const p = vytiahniDielZNazvu(t);
    if (!p.diel || p.diel !== diel) continue;
    pridaj(p.zaklad, priorita);
    if (p.zaklad.includes(":")) pridaj(p.zaklad.split(":")[0], priorita + 2);
  }

  // 2. Pri sequeloch s podtitulom ("Pán prstenů: Dvě věže") je franšíza
  //    časť pred dvojbodkou. Berieme len ak vieme, že ide o diel >= 2.
  for (const t of tituly) {
    const c = normalizujMedzery(bezDiakritiky(t)).replace(/\([^)]*\)/g, "").trim();
    if (!c.includes(":")) continue;
    const prefix = c.split(":")[0].trim();
    pridaj(prefix, maDiakritiku(t) ? 2 : 4);
  }

  // 3. Názov prvého dielu / názov kolekcie z TMDB (napr. "Fast & Furious").
  if (collection?.firstPart) {
    for (const t of [collection.firstPart.originalTitle, collection.firstPart.title]) {
      if (!t) continue;
      pridaj(t, 5);
      if (String(t).includes(":")) pridaj(String(t).split(":")[0], 5);
    }
  }
  if (collection?.name) {
    pridaj(collection.name, 6);
    if (String(collection.name).includes(":")) pridaj(String(collection.name).split(":")[0], 6);
  }

  kandidati.sort((a, b) => a.priorita - b.priorita || a.poradie - b.poradie);

  const videnie = new Set();
  const zakladneNazvy = [];
  for (const k of kandidati) {
    if (videnie.has(k.kluc)) continue;
    videnie.add(k.kluc);
    zakladneNazvy.push(k.text);
  }

  return { diel, zakladneNazvy };
}

// Rozpozná, či názov torrentu vyzerá ako kolekcia/pack a aké čísla dielov
// obsahuje (rozsahy "1-8", samostatné čísla, rímske číslice).
function parsujKolekciu(nazovTorrentu) {
  const raw = bezDiakritiky(String(nazovTorrentu || "")).toLowerCase();

  // Počet filmov ("8 filmů", "8 movies") je počet dielov, nie číslo dielu.
  const jePackPodlaPoctu = /\b\d{1,2}\s*(?:filmu|filmy|filmov|films?|movies?|dilu|dielov|parts?|casti)\b/.test(raw);
  const jePack = jePackPodlaPoctu ||
    /\b(?:komplet|kompletni|kolekce|kolekcia|kolekcija|collection|colection|saga|trilogie|trilogia|trilogy|quadrilogy|anthology|antologia|boxset|box\s*set|bundle|packs?|balik|balicek|sada|filmova\s+serie|filmova\s+sada)\b/.test(raw);

  const rozsahy = [];
  const rangeRe = /(?<!\d)(\d{1,2})\s*\.?\s*[-–—]\s*(\d{1,2})(?!\d)/g;
  let m;
  while ((m = rangeRe.exec(raw))) {
    const lo = parseInt(m[1], 10);
    const hi = parseInt(m[2], 10);
    if (lo >= 1 && hi <= 99 && hi > lo) rozsahy.push([lo, hi]);
  }

  let cistenie = raw
    // 4-miestne roky a technické tagy (aby sa "1080" alebo "5.1" nepovažovali za diel)
    .replace(/(?<!\d)(?:19|20)\d{2}(?!\d)/g, " ")
    .replace(/\b(?:2160|1080|720|480)[pi]\b/g, " ")
    .replace(/\b(?:[48])k\b/g, " ")
    .replace(/\bhdr10\+?\b/g, " ")
    .replace(/\b3d\b/g, " ")
    .replace(/\b(?:x|h)\.?26[45]\b/g, " ")
    .replace(/\b(?:8|10|12)\s*-?\s*bits?\b/g, " ")
    .replace(/\bhi10p?\b/g, " ")
    .replace(/\b\d{1,3}\s*fps\b/g, " ")
    // Zvukové kanály vrátane "DDP5.1", "AAC 2.0", "Atmos 7.1.4" a podobne.
    .replace(/(?:\b(?:ddp?|aac|ac3|eac3|dts(?:-hd)?|truehd|atmos|flac|opus|mp3|lpcm|pcm)\s*)?(?<![\d.])[1-9]\s*[._]\s*[01](?:\s*[._]\s*\d)?(?!\d)/g, " ")
    .replace(/\b\d{1,2}\s*(?:ch|channel|channels|kanal|kanaly)\b/g, " ")
    .replace(/(?<!\d)\d{1,2}\s*\.?\s*[-–—]\s*\d{1,2}(?!\d)/g, " ");

  // Počet filmov ("8 filmů", "8 movies") je počet dielov, nie číslo dielu.
  cistenie = cistenie.replace(/\b(\d{1,2})\s*(?:filmu|filmy|filmov|films?|movies?|dilu|dielov|parts?|casti)\b/g, " ");

  const cisla = [];
  const numRe = /(?<!\d)(\d{1,2})(?!\d)/g;
  while ((m = numRe.exec(cistenie))) {
    const n = parseInt(m[1], 10);
    if (n >= 1 && n <= 20) cisla.push(n);
  }

  const rimske = [];
  const rimRe = /\b(ii|iii|iv|vi|vii|viii|ix)\b/g;
  while ((m = rimRe.exec(cistenie))) {
    rimske.push(RIMSKY_DIEL[m[1]]);
  }

  return {
    jePack,
    rozsahy,
    cisla,
    rimske,
    jeKolekcia: jePack || rozsahy.length > 0
  };
}

// Povie, či torrent/kolekcia podľa názvu pokrýva požadovaný diel.
// Kolekcia bez akéhokoľvek čísla dielu sa berie ako kandidát (obsah overí až
// výber súboru vnútri .torrentu), ale samostatný film nikdy nie je kolekcia.
function kolekciaObsahujeDiel(nazovTorrentu, diel) {
  const info = parsujKolekciu(nazovTorrentu);
  if (!info.jeKolekcia) return false;

  const n = Number(diel);
  if (!Number.isInteger(n) || n < 1) return true;

  if (info.rozsahy.some(([lo, hi]) => n >= lo && n <= hi)) return true;
  if (info.cisla.includes(n)) return true;
  if (info.rimske.includes(n)) return true;

  const ziadneExplicitneCislo =
    info.rozsahy.length === 0 &&
    info.cisla.length === 0 &&
    info.rimske.length === 0;

  return ziadneExplicitneCislo;
}

module.exports = {
  zistiDielAFranchise,
  parsujKolekciu,
  kolekciaObsahujeDiel
};
