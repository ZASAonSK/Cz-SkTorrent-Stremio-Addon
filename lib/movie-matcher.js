const { escapeRegExp, logWarn, normalizeTorrentName, odstranDiakritiku, jeCelyTitulokVNazve, RELEASE_SLOVA } = require("./common");
const { cisloEpizodyZNazvu, kolekciaObsahujeDiel, parsujKolekciu, rozsahRokov } = require("./collection-matcher");

function ziskajMovieTarget(metaInfo, zakladneNazvy = []) {
  const kandidati = [
    metaInfo?.titleOriginal,
    metaInfo?.titleCz,
    ...(Array.isArray(zakladneNazvy) ? zakladneNazvy : [])
  ].filter(Boolean);

  for (const raw of kandidati) {
    const normalized = normalizeTorrentName(raw)
      .replace(/\b(19|20)\d{2}\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const match = normalized.match(/^(.*?)(?:\s+(\d+))?$/);
    if (!match) continue;

    const baseTitle = (match[1] || '').trim();
    const sequelNumber = match[2] ? parseInt(match[2], 10) : null;
    if (baseTitle) return { baseTitle, sequelNumber };
  }
  return { baseTitle: null, sequelNumber: null };
}

// Spolocna normalizacia (lomka "/" sa meni na medzeru)
function normalizeText(s) {
  return odstranDiakritiku(String(s || ''))
    .toLowerCase()
    .replace(/stiahni si/gi, ' ')
    // Tituly z metadát často používajú strednú bodku (WALL·E), zatiaľ čo
    // releasy na trackeri používajú pomlčku alebo obyčajnú medzeru (WALL-E).
    .replace(/[._\-\u00b7\u2022\u2027()[\]{}:/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Zo vsetkych titulov spravi zoznam {base, seq}
function zostavBases(targets) {
  const bases = [];
  const seen = new Set();
  for (const t of targets) {
    const clean = t.replace(/\b(19|20)\d{2}\b/g, ' ').replace(/\s+/g, ' ').trim();
    const m = clean.match(/^(.*?)(?:\s+(\d+))?$/);
    if (m && m[1] && m[1].trim()) {
      const base = m[1].trim();
      const seq = m[2] ? parseInt(m[2], 10) : null;
      const key = base + '|' + seq;
      if (!seen.has(key)) {
        seen.add(key);
        bases.push({ base, seq });
      }
    }
  }
  return bases;
}

// "Pán prstenů" z "Pán prstenů: Dvě věže" je názov série. Torrent alebo súbor,
// ktorý sa volá len takto, je zvyčajne prvý diel. Neplatí, keď je to celý názov
// hľadaného filmu ("Star Wars", 1977) alebo keď je hľadaný film prvý v sérii.
function nazvySerieZTitulov(meta, nazvy = []) {
  if (meta?.jePrvyDiel) return new Set();
  const tituly = [meta?.titleOriginal, meta?.titleCz, ...(Array.isArray(nazvy) ? nazvy : [])].map(t => String(t || ""));
  const serie = new Set(tituly.filter(t => t.includes(":")).map(t => normalizeText(t.split(":")[0])));
  for (const t of [meta?.titleOriginal, meta?.titleCz]) serie.delete(normalizeText(t));
  return serie;
}

// Balík, ktorého rozsah rokov začína rokom filmu, má hľadaný film ako prvý.
function zacinaFilmom(nazovTorrentu, meta) {
  return !!meta?.yearStart && rozsahRokov(nazovTorrentu)?.[0] === meta.yearStart;
}

function movieTorrentMatches(torrentName, metaInfo, zakladneNazvy = []) {
  const name = normalizeText(torrentName);
  const targets = [
    metaInfo?.titleOriginal,
    metaInfo?.titleCz,
    ...(Array.isArray(zakladneNazvy) ? zakladneNazvy : [])
  ].filter(Boolean).map(normalizeText);

  if (targets.length === 0) return true;

  const bases = zostavBases(targets);
  if (bases.length === 0) return true;

  // Skusa VSETKY tituly, nie len prvy. Titul musí byť v názve celý — "Lucky"
  // nesedí na "Lucky Louie S01E01", lebo ide o iný titul.
  const hit = bases.find(b => jeCelyTitulokVNazve(torrentName, b.base));
  if (!hit) {
    logWarn(`[FILTER OUT] ${torrentName} | reason=BASE_MISMATCH | bases=${bases.map(b => b.base).join(' ; ')} | name="${name}"`);
    return false;
  }
  // Číslo dielu z kolekcie platí len pre balíky. Samostatný "Matrix Reloaded
  // (2003)" dvojku v názve nemá a nesmie kvôli nej vypadnúť.
  const explicitPart = Number(metaInfo?.partNumber);
  // "Star Wars 1-3 (1977-1983)" začína hľadaným filmom, hoci je to Epizóda IV.
  if (explicitPart >= 1 && zacinaFilmom(torrentName, metaInfo) && parsujKolekciu(torrentName).jeKolekcia) return true;
  const dielBalika = (Number.isInteger(explicitPart) && explicitPart >= 1) ? explicitPart : hit.seq;

  // Bez známeho dielu ostáva pôvodný užší zoznam slov: širší by prvým dielom
  // zahodil balíky, ktoré im doteraz prešli podľa roku.
  const balik = dielBalika !== null ? parsujKolekciu(torrentName) : null;
  const pack = /\b(komplet|pack|kolekce|kolekcia|collection|saga|trilogy|quadrilogy)\b/i.test(name) || !!balik?.jePack;
  const rawName = odstranDiakritiku(String(torrentName || '')).toLowerCase();
  const range = (dielBalika !== null) ? rawName.match(/\b(\d{1,2})\s*[-–]\s*(\d{1,2})\b/) : null;

  if (balik?.rozsahy.length > 0 && kolekciaObsahujeDiel(torrentName, dielBalika)) return true;

  if (metaInfo?.yearStart && !pack && !range) {
    const years = [...name.matchAll(/\b(19|20)\d{2}\b/g)].map(m => parseInt(m[0], 10));
    const allowedYears = [metaInfo.yearStart - 1, metaInfo.yearStart, metaInfo.yearStart + 1];
    if (years.length > 0 && !years.some(year => allowedYears.includes(year))) {
      logWarn(`[FILTER OUT] ${torrentName} | reason=YEAR_MISMATCH`);
      return false;
    }

    if (years.length === 0 && dielBalika === null) {
      const jeKolekcia = /\b(komplet|bijak|kolekce|kolekcia|collection|saga|trilogy|desnej)\b/i.test(name);
      if (jeKolekcia) {
        logWarn(`[FILTER OUT] ${torrentName} | reason=COLLECTION_NO_YEAR`);
        return false;
      }
    }
  }

  if (pack && dielBalika !== null) {
    if (kolekciaObsahujeDiel(torrentName, dielBalika)) return true;
    logWarn(`[FILTER OUT] ${torrentName} | reason=PACK_PART_MISMATCH`);
    return false;
  }

  const sequelNumber = range ? dielBalika : hit.seq;
  if (sequelNumber === null && dielBalika !== null) {
    // "Pán prstenů 1" (bez roku) pri dvojke: číslo hneď za názvom je iný diel.
    const cislo = cisloPoZaklade(name, hit.base);
    if (cislo !== null && cislo !== dielBalika) {
      logWarn(`[FILTER OUT] ${torrentName} | reason=SEQUEL_MISMATCH`);
      return false;
    }
    // "Pán prstenů (2001)" pri Dvoch vežiach: len názov série a iný rok.
    const serie = nazvySerieZTitulov(metaInfo, zakladneNazvy);
    const celyTitul = bases.some(b => !serie.has(b.base) && jeCelyTitulokVNazve(torrentName, b.base));
    if (cislo === null && !celyTitul && !rokyVNazve(torrentName).includes(metaInfo?.yearStart)) {
      logWarn(`[FILTER OUT] ${torrentName} | reason=SERIES_NAME_ONLY`);
      return false;
    }
  }

  if (sequelNumber !== null) {
    if (range) {
      const lo = parseInt(range[1], 10);
      const hi = parseInt(range[2], 10);
      if (sequelNumber >= lo && sequelNumber <= hi) return true;
    }
    const digitMatches = [...name.matchAll(/\b(\d{1,2})\b/g)].map(m => parseInt(m[1], 10));
    if (digitMatches.includes(sequelNumber)) return true;
    if (sequelNumber === 2 && /\bii\b/i.test(name)) return true;

    logWarn(`[FILTER OUT] ${torrentName} | reason=SEQUEL_MISMATCH`);
    return false;
  }

  if (pack) {
    logWarn(`[FILTER OUT] ${torrentName} | reason=PACK_NO_SEQUEL`);
    return false;
  }

  return true;
}

// `overeneIds`: ids of torrents returned by the exact ČSFD-link search. The
// link identifies the film, so those torrents are kept even when their name
// does not contain the title from metadata. Without a TMDB key the metadata has
// only English names ("Kolya"), while the tracker uses the Czech one ("Kolja"),
// so a name check would drop every correctly found Czech/Slovak release.
function vyfiltrujMovieTorrenty(torrenty, metaInfo, zakladneNazvy = [], overeneIds = null, kolekciaIds = null) {
  const before = torrenty.length;
  const filtered = torrenty.filter(t =>
    (overeneIds && overeneIds.has(t.id)) ||
    (kolekciaIds && kolekciaIds.has(t.id)) ||
    movieTorrentMatches(t.name, metaInfo, zakladneNazvy));
  logWarn(`MOVIE FILTER: ${before} -> ${filtered.length}`);
  return filtered;
}

function romanToInt(str) {
  const map = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };
  return map[str.toLowerCase()] || null;
}

// Roman numerals of later parts. "i" (= 1), "v" and "x" are left out on
// purpose: "v" is a common Czech/Slovak preposition ("Dobrodružství v Dinotopii").
const RIMSKE_DIELY = { ii: 2, iii: 3, iv: 4, vi: 6, vii: 7, viii: 8, ix: 9 };

// The title is directly followed by a later part number: "Kmotr 2",
// "Matrix 2 Reloaded", "Kmotr II". For a target without a sequel number such a
// file is a different film of the same series. Audio channels ("5 1") and
// four-digit years do not count.
function jeInyDielSerie(normalizedName, base) {
  const vzor = escapeRegExp(base).replace(/\s+/g, "\\s+");
  const re = new RegExp(`(?:^|\\s)${vzor}\\s+(\\d{1,2}|ii|iii|iv|vi|vii|viii|ix)(?=\\s|$)(?!\\s\\d\\b)`, "g");
  let m;
  while ((m = re.exec(normalizedName))) {
    const n = /\d/.test(m[1]) ? parseInt(m[1], 10) : RIMSKE_DIELY[m[1]];
    if (n >= 2 && n <= 20) return true;
  }
  return false;
}

const PRIPONA_VIDEA = /\.(?:mkv|avi|mp4|m4v)$/i;

const RIMSKE_VSETKY = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9 };

// Číslo dielu hneď za základom názvu série: "Pán Prstenu 1 ...", "Kmotr II".
// "1-3", roky ani rozlíšenia sa sem nedostanú (vyžaduje sa jedna skupina).
// Ani zvukové kanály: "Star Wars 5.1" nie je piaty diel.
function cisloPoZaklade(normalizedName, base) {
  const vzor = escapeRegExp(base).replace(/\s+/g, "\\s+");
  const re = new RegExp(`(?:^|\\s)${vzor}\\s+(\\d{1,2}|iii|ii|iv|vi{0,3}|ix|i)(?=\\s|$)(?!\\s[01](?:\\s|$))`, "g");
  let m;
  while ((m = re.exec(normalizedName))) {
    const raw = m[1].toLowerCase();
    const n = /^\d+$/.test(raw) ? parseInt(raw, 10) : RIMSKE_VSETKY[raw];
    if (Number.isInteger(n) && n >= 1 && n <= 20) return n;
  }
  return null;
}

// Rozsah v mene priečinka ("Star Wars 1-6/") nie je číslo dielu.
function bezRozsahov(cesta) {
  const c = String(cesta || "").split(/[\\/]/);
  const meno = c.pop();
  return [...c.map(p => p.replace(/(?<!\d)\d{1,2}\s*\.?\s*[-–—]\s*\d{1,2}(?!\d)|\b[ivx]+\s*[-–—]\s*[ivx]+\b/gi, " ")), meno].join("/");
}

// Upútavky, ukážky a bonusy: podľa mena alebo veľkosti oproti najväčšiemu.
function bezBonusov(subory) {
  const najvacsi = Math.max(0, ...subory.map(f => f.length || 0));
  return subory.filter(f => (f.length || 0) >= najvacsi * 0.2 &&
    !/\b(?:trailer|sample|bonus|ukazka|upoutavka|making)\b/.test(normalizeText(menoSuboru(f.path))));
}

function menoSuboru(cesta) {
  return String(cesta || "").split(/[\\/]/).pop();
}

// Číslo v mene súboru má prednosť pred priečinkom ("Kmotr 1-3/Kmotr 2.avi").
function cisloDieluSuboru(cesta, base) {
  const c = bezRozsahov(String(cesta || "").replace(PRIPONA_VIDEA, ""));
  return cisloPoZaklade(normalizeText(menoSuboru(c)), base) ?? cisloPoZaklade(normalizeText(c), base);
}

function movieFileMatches(filePath, meta, zakladneNazvy = []) {
  // The extension is not part of the name: "bobule.avi" must match "Bobule".
  filePath = String(filePath || "").replace(PRIPONA_VIDEA, "");
  const name = normalizeText(filePath);
  const targets = [
    meta?.titleOriginal,
    meta?.titleCz,
    ...(Array.isArray(zakladneNazvy) ? zakladneNazvy : [])
  ].filter(Boolean).map(normalizeText);

  const bases = zostavBases(targets);
  if (bases.length === 0) return false;

  // "Rychle a zběsile" z "Rychle a zběsile: Tokijská jízda" je názov série.
  // Súbor, ktorý sa volá len takto, je zvyčajne prvý diel, nie hľadaný.
  const nazvySerie = nazvySerieZTitulov(meta, zakladneNazvy);
  const maPresnyRok = !!meta?.yearStart && rokyVNazve(filePath).includes(meta.yearStart);

  const explicitPart = Number(meta?.partNumber);
  const pozadovanyDiel = Number.isInteger(explicitPart) && explicitPart >= 1 && explicitPart <= 20
    ? explicitPart
    : null;

  const hit = bases.find(b => {
    if (!jeCelyTitulokVNazve(filePath, b.base)) return false;
    if (b.seq !== null || pozadovanyDiel === null) return true;
    // Pri kolekcii s explicitným dielom (TMDB partNumber) sa nesmie vybrať
    // súbor s iným číslom dielu, napr. "Pán Prstenu 1 ..." pri dvojke.
    const cislo = cisloDieluSuboru(filePath, b.base);
    if (cislo === null && nazvySerie.has(b.base)) return maPresnyRok;
    return cislo === null || cislo === pozadovanyDiel;
  });
  if (!hit) return false;
  const sequelNumber = hit.seq;

  if (sequelNumber === null && jeInyDielSerie(name, hit.base)) {
    if (!(pozadovanyDiel !== null && cisloDieluSuboru(filePath, hit.base) === pozadovanyDiel)) return false;
  }

  if (sequelNumber !== null) {
    const nums = [...name.matchAll(/\b(\d{1,2})\b/g)].map(m => parseInt(m[1], 10));
    if (nums.includes(sequelNumber)) return true;

    const romanMatches = [...name.matchAll(/\b(x|ix|viii|vii|vi|v|iv|iii|ii|i)\b/gi)];
    for (const rm of romanMatches) {
      if (romanToInt(rm[1]) === sequelNumber) return true;
    }
    return false;
  }

  if (meta?.yearStart) {
    const years = [...name.matchAll(/\b(19|20)\d{2}\b/g)].map(m => parseInt(m[0], 10));
    const allowedYears = [meta.yearStart - 1, meta.yearStart, meta.yearStart + 1];
    if (years.length > 0 && !years.some(year => allowedYears.includes(year))) return false;
  }

  return true;
}

const VZOR_KOLEKCIE = /\b(?:komplet|kolekce|kolekcia|collection|trilogie|trilogia|trilogy|saga|pack|filmu|filmov|movies)\b|\b\d{1,2}\s*[-–]\s*\d{1,2}\b|\b(?:19|20)\d{2}\s*[-–]\s*(?:19|20)\d{2}\b/i;

function rokyVNazve(path) {
  return [...String(path || "").matchAll(/(?<!\d)((?:19|20)\d{2})(?!\d)/g)].map(m => parseInt(m[1], 10));
}

// Some occurrence of a title in the file name is followed only by release
// words, a number (year, resolution) or nothing: "Matrix CZ.avi" yes,
// "Matrix-Revolutions-.CZ.avi" no. An English "the" after the title is skipped
// ("Matrix,The - Matrix.avi").
function jeCistyNazov(path, meta, nazvy = []) {
  const slova = normalizeText(String(path || "").replace(PRIPONA_VIDEA, "")).split(/[^a-z0-9]+/).filter(Boolean);
  const tituly = [meta?.titleOriginal, meta?.titleCz, ...nazvy].filter(Boolean)
    .map(t => normalizeText(t).split(/[^a-z0-9]+/).filter(Boolean)).filter(t => t.length > 0);
  for (const titul of tituly) {
    for (let i = 0; i + titul.length <= slova.length; i++) {
      if (!titul.every((w, k) => slova[i + k] === w)) continue;
      let j = i + titul.length;
      while (slova[j] === "the") j++;
      const dalsie = slova[j];
      if (dalsie === undefined || /^\d/.test(dalsie) || RELEASE_SLOVA.has(dalsie) || titul.includes(dalsie)) return true;
    }
  }
  return false;
}

// V balíku bez zhody názvu určí diel číslo: "Kmotr 2.avi" pre Kmotr II,
// "Hviezdne vojny - epizóda 1" pre Epizodu I. Iba ak sedí práve jeden súbor
// a rok v jeho názve (ak tam je) neodporuje filmu. Upútavky a bonusy sa
// nepočítajú. Meno priečinka rozhoduje, len keď mená súborov nič nepovedia.
function jedinyPodlaCisla(subory, meta, nazvy) {
  const epizoda = [meta?.titleOriginal, meta?.titleCz, ...nazvy].map(cisloEpizodyZNazvu).find(Boolean) || null;
  const diel = Number(meta?.partNumber) || null;
  // Séria "The Matrix" má v balíku súbory "Matrix 2.mkv".
  const serie = (meta?.nazvySerie || []).map(n => normalizeText(n).replace(/^the (?=.)/, "")).filter(Boolean);
  if (!epizoda && !(diel && serie.length)) return null;

  const filmy = bezBonusov(subory);

  const sediNazov = (nazov) => {
    const roky = rokyVNazve(nazov);
    if (meta?.yearStart && roky.length > 0 && !roky.some(y => Math.abs(y - meta.yearStart) <= 1)) return false;
    if (epizoda && cisloEpizodyZNazvu(nazov) === epizoda) return true;
    return !!diel && serie.some(s => cisloPoZaklade(normalizeText(nazov), s) === diel);
  };
  const casti = f => bezRozsahov(f.path.replace(PRIPONA_VIDEA, "")).split(/[\\/]/);
  for (const cast of [f => casti(f).pop(), f => casti(f).slice(-2, -1)[0] || ""]) {
    const sedi = filmy.filter(f => sediNazov(cast(f)));
    if (sedi.length > 0) return sedi.length === 1 ? sedi[0] : null;
  }
  return null;
}

// "Star Wars 1.avi" v balíku (1977-1983) nie je Epizóda I (1999). Keď je rok
// filmu mimo rozsahu balíka, číslo dielu nestačí. Rozsahy na SKTorrente bývajú
// nepresné, preto celý názov filmu, číslo epizódy alebo presný rok platia ďalej.
function suboryPodlaRokov(subory, meta, nazvy, nazovTorrentu) {
  const roky = rozsahRokov(nazovTorrentu);
  if (!roky || !meta?.yearStart || (meta.yearStart >= roky[0] - 1 && meta.yearStart <= roky[1] + 1)) return subory;
  const tituly = [meta.titleOriginal, meta.titleCz, ...nazvy].filter(Boolean);
  const serie = nazvySerieZTitulov(meta, nazvy);
  const epizoda = tituly.map(cisloEpizodyZNazvu).find(Boolean) || null;
  return subory.filter(f => rokyVNazve(f.path).includes(meta.yearStart) ||
    (epizoda && cisloEpizodyZNazvu(menoSuboru(f.path)) === epizoda) ||
    tituly.some(t => !serie.has(normalizeText(t)) && jeCelyTitulokVNazve(f.path.replace(PRIPONA_VIDEA, ""), t)));
}

// Picks the video file of the requested film inside a movie torrent.
// `videoSubory` must be sorted by size, largest first.
//
// Collections ("Matrix 1-3", "Pán prstenů Trilogie", "Asterix a Obelix 1-4")
// used to fall back to the largest file, which is usually another part
// (Matrix -> Revolutions, Kmotr -> Kmotr II). Now:
//   1. a file whose name matches the title (CZ/SK names included) wins,
//      preferring one with the film's year;
//   2. otherwise a torrent with one feature-length video (plus samples or
//      extras), or one that does not look like a collection, keeps the old
//      behaviour: the largest file;
//   3. otherwise (a collection) the file is chosen only when the release year
//      identifies it; if not, null: better no stream than the wrong film.
function vyberFilmovySubor(videoSubory, meta, nazvy = [], nazovTorrentu = "") {
  if (!Array.isArray(videoSubory) || videoSubory.length === 0) return null;
  const rok = meta?.yearStart || null;
  const maDiel = Number(meta?.partNumber) >= 1;
  if (maDiel && zacinaFilmom(nazovTorrentu, meta)) meta = { ...meta, jePrvyDiel: true };
  if (maDiel) videoSubory = suboryPodlaRokov(videoSubory, meta, nazvy, nazovTorrentu);
  if (videoSubory.length === 0) return null;
  const maRok = (f, tolerancia = 0) => !!rok && rokyVNazve(f.path).some(y => Math.abs(y - rok) <= tolerancia);
  const jedinySRokom = (subory) => {
    for (const tol of [0, 1]) {
      const s = subory.filter(f => maRok(f, tol));
      if (s.length === 1) return s[0];
      if (s.length > 1) return null;
    }
    return null;
  };

  const zhody = videoSubory.filter(f => movieFileMatches(f.path, meta, nazvy));
  if (zhody.length === 1) return zhody[0];
  if (zhody.length > 1) {
    // "Matrix CZ.avi" vs "Matrix-Revolutions-.CZ.avi": both contain the title;
    // prefer the release year, then a name with no other word after the title.
    return zhody.find(f => maRok(f)) || zhody.find(f => jeCistyNazov(f.path, meta, nazvy)) || zhody[0];
  }

  const najvacsi = videoSubory[0];
  const hlavne = najvacsi.length
    ? videoSubory.filter(f => (f.length || 0) >= najvacsi.length * 0.5)
    : videoSubory;
  const jeKolekcia = hlavne.length >= 3 || VZOR_KOLEKCIE.test(odstranDiakritiku(String(nazovTorrentu || ""))) ||
    // "Kmotr I, II" alebo "Antologie" s dvoma súbormi.
    (maDiel && parsujKolekciu(nazovTorrentu).jeKolekcia);
  if (jeKolekcia) {
    const podlaCisla = jedinyPodlaCisla(videoSubory, meta, nazvy);
    if (podlaCisla) return podlaCisla;
  }
  if (hlavne.length <= 1) {
    // Kolekcia s jediným (alebo výrazne prevládajúcim) súborom, ktorý nesedí
    // na požadovaný titul/rok, sa nesmie prehrať ako „najväčší súbor“ — mohol
    // by to byť iný diel série.
    if (jeKolekcia && zhody.length === 0) {
      logWarn(`[TORRENT: ${nazovTorrentu}] VYRADENÝ! Kolekcia nemá súbor zodpovedajúci filmu.`);
      return null;
    }
    return najvacsi;
  }
  if (!jeKolekcia) return najvacsi;

  return jedinySRokom(hlavne);
}

module.exports = { bezBonusov, movieFileMatches, movieTorrentMatches, vyberFilmovySubor, vyfiltrujMovieTorrenty, ziskajMovieTarget };
