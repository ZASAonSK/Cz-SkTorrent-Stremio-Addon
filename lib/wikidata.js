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
const { logApi, logWarn, withCache } = require("./common");

const WIKIDATA_API_URL = "https://www.wikidata.org/w/api.php";
// Wikimedia asks API clients for a descriptive User-Agent with a contact URL.
const WIKIDATA_USER_AGENT = "Stremio-CSFD-Resolver/1.0 (+https://github.com/ZASAonSK/Cz-SkTorrent-Stremio-Addon)";
const WIKIDATA_TIMEOUT_MS = 4000;
const WIKIDATA_CACHE_MS = 7 * 24 * 60 * 60 * 1000;

const PROP_IMDB = "P345";
const PROP_TMDB_MOVIE = "P4947";
const PROP_TMDB_TV = "P4983";
const PROP_CSFD = "P2529";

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

module.exports = { ziskatWikidataInfo, spracujWikidataOdpoved };
