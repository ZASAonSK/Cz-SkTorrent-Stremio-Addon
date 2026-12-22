// Wikidata lookup through the regular wikidata.org API (not the SPARQL endpoint).
//
// From an IMDb (or TMDB) id we get, in ~1 s:
//   - the ČSFD film id (property P2529), used to search SKTorrent by ČSFD link,
//   - the Czech and Slovak labels ("Kolja", "Pelíšky", "Vykoupení z věznice
//     Shawshank"), so titles match tracker names even without a TMDB key.
//
// The SPARQL endpoint (query.wikidata.org) often needs 5-25 s for the same
// lookup, so with an 8 s timeout it fails for a large share of titles. It stays
// in lib/csfd.js as a fallback.
const axios = require("axios");
const { logApi, logWarn, odstranDiakritiku, withCache } = require("./common");
const { ocistiZaklad } = require("./collection-matcher");

const WIKIDATA_API_URL = "https://www.wikidata.org/w/api.php";
// Wikimedia asks API clients for a descriptive User-Agent with a contact URL.
const WIKIDATA_USER_AGENT = "Stremio-CSFD-Resolver/1.0 (+https://github.com/ZASAonSK/Cz-SkTorrent-Stremio-Addon)";
const WIKIDATA_TIMEOUT_MS = 4000;
const WIKIDATA_CACHE_MS = 7 * 24 * 60 * 60 * 1000;

// The series lookup is optional, so it must not hold the stream request for long.
const WIKIDATA_KOLEKCIA_LIMIT_MS = 5000;

const PROP_IMDB = "P345";
const PROP_TMDB_MOVIE = "P4947";
const PROP_TMDB_TV = "P4983";
const PROP_CSFD = "P2529";
const PROP_SERIA = "P179";      // part of the series, qualifier P1545 = ordinal
const PROP_CASTI = "P527";      // has parts
const PROP_PORADIE = "P1545";

function normalizujImdbId(imdbId) {
    const value = String(imdbId || "").trim();
    return /^tt\d+$/i.test(value) ? value.toLowerCase() : null;
}

function normalizujTmdbId(tmdbId) {
    const value = String(tmdbId || "").trim();
    return /^\d+$/.test(value) ? value : null;
}

// Pure: turns the wbgetclaims + wbgetentities responses into the result.
function spracujWikidataOdpoved(qid, claimsData, labelsData) {
    const claims = claimsData?.claims?.[PROP_CSFD] || [];
    let csfdId = null;
    for (const claim of claims) {
        const m = String(claim?.mainsnak?.datavalue?.value || "").match(/^(\d+)/);
        if (m) { csfdId = m[1]; break; }
    }
    const labels = labelsData?.entities?.[qid]?.labels || {};
    const cs = String(labels.cs?.value || "").trim() || null;
    const sk = String(labels.sk?.value || "").trim() || null;
    return { qid, csfdId, cs, sk };
}

// Returns { qid, csfdId, cs, sk } (qid null = no Wikidata item), or null when
// the API could not be reached (not cached, the caller falls back).
async function ziskatWikidataInfo({ imdbId = null, tmdbId = null, typ = "movie" } = {}) {
    const imdb = normalizujImdbId(imdbId);
    const tmdb = imdb ? null : normalizujTmdbId(tmdbId);
    if (!imdb && !tmdb) return null;

    const tmdbProp = typ === "series" ? PROP_TMDB_TV : PROP_TMDB_MOVIE;
    const vyraz = imdb ? `haswbstatement:${PROP_IMDB}=${imdb}` : `haswbstatement:${tmdbProp}=${tmdb}`;
    const kluc = imdb ? `wikidata_info_v1:imdb:${imdb}` : `wikidata_info_v1:tmdb:${typ}:${tmdb}`;
    const opts = { headers: { "User-Agent": WIKIDATA_USER_AGENT }, timeout: WIKIDATA_TIMEOUT_MS };

    return withCache(kluc, WIKIDATA_CACHE_MS, async () => {
        try {
            logApi(`Wikidata API lookup: ${vyraz}`);
            const hladanie = await axios.get(WIKIDATA_API_URL, {
                ...opts,
                params: { action: "query", list: "search", srsearch: vyraz, srlimit: 1, format: "json", formatversion: 2 }
            });
            const qid = hladanie.data?.query?.search?.[0]?.title;
            if (!/^Q\d+$/.test(String(qid || ""))) {
                if (!hladanie.data?.query) throw new Error(`unexpected response ${JSON.stringify(hladanie.data).slice(0, 120)}`);
                return { qid: null, csfdId: null, cs: null, sk: null };
            }

            const [claimsRes, labelsRes] = await Promise.all([
                axios.get(WIKIDATA_API_URL, { ...opts, params: { action: "wbgetclaims", entity: qid, property: PROP_CSFD, format: "json" } }),
                axios.get(WIKIDATA_API_URL, { ...opts, params: { action: "wbgetentities", ids: qid, props: "labels", languages: "cs|sk", format: "json" } })
            ]);
            return spracujWikidataOdpoved(qid, claimsRes.data, labelsRes.data);
        } catch (error) {
            logWarn(`Wikidata API lookup zlyhal (${vyraz}): ${error?.response?.status || error?.message || error}`);
            return null;
        }
    });
}

function poradie(claim) {
    const n = Number(claim?.qualifiers?.[PROP_PORADIE]?.[0]?.datavalue?.value);
    return Number.isInteger(n) && n >= 1 ? n : null;
}

// Pure: [{ qid, partNumber }] of all series that state the film's ordinal.
function spracujSerie(claimsData) {
    return (claimsData?.claims?.[PROP_SERIA] || [])
        .map(claim => ({ qid: claim?.mainsnak?.datavalue?.value?.id, partNumber: poradie(claim) }))
        .filter(s => s.qid && s.partNumber);
}

function slova(text) {
    return odstranDiakritiku(String(text || "")).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

// "Shrek 2" is also the n-th "DreamWorks Animation feature", and "Captain
// Marvel" belongs to the "Marvel Cinematic Universe". Packs are named after the
// series whose whole name is a part of the film's title.
function seriaSediNaFilm(nazvySerie, nazvyFilmu) {
    const tituly = nazvyFilmu.map(t => ` ${slova(t).join(" ")} `);
    return nazvySerie
        .map(n => slova(ocistiZaklad(n)).join(" ").replace(/^the (?=.)/, ""))
        .some(n => n && tituly.some(t => t.includes(` ${n} `)));
}

// Film series from Wikidata in the shape of the TMDB collection, so later parts
// find their pack without a TMDB key: CZ/SK series names and the ČSFD id of the
// first part, which is the film SKTorrent packs are usually linked to.
async function ziskatWikidataKolekciu(qid, nazvyFilmu, limitMs = WIKIDATA_KOLEKCIA_LIMIT_MS) {
    if (!qid) return null;
    const hladaj = async () => {
        const vysledok = await nacitatSerieFilmu(qid);
        const serie = (vysledok?.serie || []).filter(s => s.partNumber >= 2).slice(0, 3);
        const data = await Promise.all(serie.map(s => nacitatSeriu(s.qid)));
        const i = data.findIndex(d => d && seriaSediNaFilm([...d.nazvy, d.name], nazvyFilmu));
        return i >= 0 ? { ...data[i], partNumber: serie[i].partNumber } : null;
    };
    let casovac;
    const limit = new Promise(resolve => { casovac = setTimeout(() => resolve(null), limitMs); });
    try {
        return await Promise.race([hladaj(), limit]);
    } finally {
        clearTimeout(casovac);
    }
}

// Cached on its own; a failure returns null, which withCache does not store.
async function nacitatSerieFilmu(qid) {
    return withCache(`wikidata_serie_filmu_v1:${qid}`, WIKIDATA_CACHE_MS, async () => {
        try {
            const res = await axios.get(WIKIDATA_API_URL, {
                headers: { "User-Agent": WIKIDATA_USER_AGENT }, timeout: WIKIDATA_TIMEOUT_MS,
                params: { action: "wbgetclaims", entity: qid, property: PROP_SERIA, format: "json" }
            });
            if (!res.data?.claims) throw new Error("unexpected response");
            return { serie: spracujSerie(res.data) };
        } catch (error) {
            logWarn(`Wikidata série filmu ${qid} sa nenačítali: ${error?.message || error}`);
            return null;
        }
    });
}

// The result is wrapped: withCache keeps an object with an empty `nazvy` list
// (a series with only an English label) for a minute instead of 7 days.
async function nacitatSeriu(qid) {
    const opts = { headers: { "User-Agent": WIKIDATA_USER_AGENT }, timeout: WIKIDATA_TIMEOUT_MS };
    const entita = (ids, props) => axios.get(WIKIDATA_API_URL, {
        ...opts, params: { action: "wbgetentities", ids, props, languages: "cs|sk|en|mul", format: "json" }
    }).then(r => {
        if (!r.data?.entities?.[ids]) throw new Error("unexpected response");
        return r.data.entities[ids];
    });

    const ulozene = await withCache(`wikidata_seria_v1:${qid}`, WIKIDATA_CACHE_MS, async () => {
        try {
            const s = await entita(qid, "labels|claims");
            const casti = s.claims?.[PROP_CASTI] || [];
            const prva = casti.find(c => poradie(c) === 1) || (casti.some(poradie) ? null : casti[0]);
            const prvaQid = prva?.mainsnak?.datavalue?.value?.id || null;
            const p = prvaQid ? await entita(prvaQid, "labels|claims") : null;
            const { csfdId } = spracujWikidataOdpoved(prvaQid, p, null);
            return { seria: {
                nazvy: [(s.labels?.cs || s.labels?.mul)?.value, s.labels?.sk?.value].filter(Boolean),
                name: (s.labels?.en || s.labels?.mul)?.value || null,
                firstPart: p ? { csfdId, title: p.labels?.cs?.value || null, originalTitle: (p.labels?.en || p.labels?.mul)?.value || null } : null
            } };
        } catch (error) {
            logWarn(`Wikidata séria ${qid} sa nenačítala: ${error?.message || error}`);
            return null;
        }
    });
    return ulozene?.seria || null;
}

module.exports = { ziskatWikidataInfo, ziskatWikidataKolekciu, spracujWikidataOdpoved, spracujSerie, seriaSediNaFilm };
