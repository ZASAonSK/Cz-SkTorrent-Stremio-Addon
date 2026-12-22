const axios = require("axios");
const { decode } = require("entities");
const { logApi, logError, logSuccess, logWarn, withCache } = require("./common");
const { pridajTvdbNazvy, pridajTvdbNazvyPodlaImdb, pridajImdbSuggestionNazov } = require("./tvdb");
const { ziskatWikidataInfo, ziskatWikidataKolekciu } = require("./wikidata");

// Adds the Czech/Slovak Wikidata labels to the names. They go to the END of the
// set, so the primary search query (first name) stays the same. Returns the
// Czech label to use as titleCz when TMDB gave no Czech translation.
function pridajWikidataNazvy(nazvy, wd) {
    if (!wd) return null;
    for (const n of [wd.cs, wd.sk]) if (n) nazvy.add(n);
    return wd.cs || null;
}

// Minisériu, na ktorú nadviazal seriál, vedie Cinemeta ako špeciály seriálu:
// Dinotopia (tt0310443) má S00E01-E03 "Miniseries Episode 1-3". Vráti čísla
// týchto epizód; na SKTorrente je miniséria samostatný torrent bez série.
function dielyMiniserie(videos) {
    return (Array.isArray(videos) ? videos : [])
        .filter(v => v && v.season === 0)
        .filter(v => {
            const m = String(v.name || v.title || "").match(/^\s*mini-?series\b\D*(\d{1,2})\s*$/i);
            return m && parseInt(m[1], 10) === (v.episode || v.number);
        })
        .map(v => v.episode || v.number);
}

function parseYearRange(y) {
    if (!y) return { yearStart: null, yearEnd: null };
    const s = String(y).trim();
    const m = s.match(/^(\d{4})(?:\s*-\s*(\d{4})?)?$/);
    if (!m) return { yearStart: null, yearEnd: null };
    return { yearStart: m[1] ? parseInt(m[1]) : null, yearEnd: m[2] ? parseInt(m[2]) : null };
}

// TMDB kolekcia (belongs_to_collection) vracia zoznam dielov. Pre potreby
// vyhľadávania kolekcií potrebujeme číslo dielu, prvý diel a názov franšízy.
function zostavKolekciuZDat(collectionData, tmdbId) {
    if (!collectionData) return null;

    const casti = Array.isArray(collectionData.parts)
        ? collectionData.parts.filter(p => p && p.id)
        : [];

    const zoradene = [...casti].sort((a, b) => {
        const da = String(a.release_date || "9999-12-31");
        const db = String(b.release_date || "9999-12-31");
        return da.localeCompare(db) || (Number(a.id) - Number(b.id));
    });

    const index = zoradene.findIndex(p => String(p.id) === String(tmdbId));
    const prva = zoradene[0] || null;
    const rok = prva?.release_date ? parseInt(String(prva.release_date).slice(0, 4), 10) : null;

    return {
        id: collectionData.id || null,
        name: collectionData.name || null,
        partNumber: index >= 0 ? index + 1 : null,
        totalParts: zoradene.length || null,
        firstPart: prva ? {
            tmdbId: String(prva.id),
            title: prva.title || null,
            originalTitle: prva.original_title || null,
            year: Number.isFinite(rok) ? rok : null
        } : null
    };
}

async function ziskatKolekciuPreTmdbFilm(detail, tmdbId, tmdbKey) {
    const zaklad = detail?.belongs_to_collection;
    if (!zaklad || !zaklad.id || !tmdbKey) return null;

    const data = await withCache(`tmdb_collection_v1:${zaklad.id}`, 7 * 24 * 60 * 60 * 1000, async () => {
        try {
            const res = await axios.get(`https://api.themoviedb.org/3/collection/${zaklad.id}`, {
                params: { api_key: tmdbKey },
                timeout: 4000
            });
            return res.data || null;
        } catch (error) {
            logWarn(`TMDB kolekcia ${zaklad.id} sa nenačítala: ${error.message}`);
            return null;
        }
    });

    return zostavKolekciuZDat(data || { id: zaklad.id, name: zaklad.name, parts: [] }, tmdbId);
}

// Séria z Wikidát sa dopĺňa mimo cache názvov, aby jej krátky výpadok
// nevypol hľadanie balíkov na hodiny. Jej vlastné výsledky sa cachujú zvlášť.
async function ziskatVsetkyNazvyARok(zdrojId, vlastnyTyp, tmdbKey, tvdbKey) {
    const data = await nacitatNazvyARok(zdrojId, vlastnyTyp, tmdbKey, tvdbKey);
    if (vlastnyTyp !== "movie" || !data?.nazvy?.length || data.collection?.partNumber) return data;
    // Bez qid v cache názvov mohla Wikidata vtedy len zlyhať, skúsi sa znova.
    const qid = data.wikidataQid || (await ziskatWikidataInfo({ imdbId: data.imdbId, tmdbId: data.tmdbId, typ: vlastnyTyp }))?.qid;
    const seria = await ziskatWikidataKolekciu(qid, data.nazvy);
    return seria ? { ...data, collection: seria } : data;
}

async function nacitatNazvyARok(zdrojId, vlastnyTyp, tmdbKey, tvdbKey) {
    const isTmdbSource = zdrojId.startsWith("tmdb:");
    return withCache(`names_year_v7:${zdrojId}`, 21600000, async () => {
        logApi(`Fetching metadata pre ID: ${zdrojId} (${vlastnyTyp})`);
        const nazvy = new Set();

        let titleOriginal = null;
        let titleCz = null;
        let maCzPreklad = false;
        let yearStart = null;
        let yearEnd = null;
        let collection = null;
        let miniserieDiely = [];
        let wikidataQid = null;

        const tmdbTyp = vlastnyTyp === "series" ? "tv" : "movie";
        let imdbId = isTmdbSource ? null : zdrojId;
        let tmdbId = null;

        if (isTmdbSource) {
            tmdbId = zdrojId.split(":")[1];
            if (!tmdbKey) {
                logWarn(`TMDB ID ${tmdbId} prišlo, ale chýba TMDB API kľúč v konfigurácii.`);
                return { nazvy: [], rok: null, meta: {}, imdbId: null, collection: null };
            }

            try {
                const det = await axios.get(`https://api.themoviedb.org/3/${tmdbTyp}/${tmdbId}`, {
                    params: { api_key: tmdbKey },
                    timeout: 4000
                });
                if (vlastnyTyp === "movie") {
                    collection = await ziskatKolekciuPreTmdbFilm(det.data, tmdbId, tmdbKey);
                }
                if (vlastnyTyp === "series") {
                    titleOriginal = det.data?.original_name || null;
                    if (det.data?.name) { nazvy.add(det.data.name); titleCz = det.data.name; }
                    if (det.data?.first_air_date) yearStart = parseInt(det.data.first_air_date.slice(0, 4));
                    if (det.data?.last_air_date) yearEnd = parseInt(det.data.last_air_date.slice(0, 4));
                } else {
                    titleOriginal = det.data?.original_title || null;
                    if (det.data?.title) { nazvy.add(det.data.title); titleCz = det.data.title; }
                    if (det.data?.release_date) yearStart = parseInt(det.data.release_date.slice(0, 4));
                }
                if (titleOriginal) nazvy.add(titleOriginal);

                const trans = await axios.get(`https://api.themoviedb.org/3/${tmdbTyp}/${tmdbId}/translations`, {
                    params: { api_key: tmdbKey }, timeout: 4000
                });
                if (trans.data?.translations) {
                    trans.data.translations.forEach(tr => {
                        const name = (tr.data || {}).title || (tr.data || {}).name;
                        if (name && ["cs", "sk", "en"].includes(tr.iso_639_1)) {
                            nazvy.add(name);
                            if (tr.iso_639_1 === "cs") { titleCz = name; maCzPreklad = true; }
                        }
                    });
                }

                try {
                    const ext = await axios.get(`https://api.themoviedb.org/3/${tmdbTyp}/${tmdbId}/external_ids`, {
                        params: { api_key: tmdbKey }, timeout: 4000
                    });
                    imdbId = ext.data?.imdb_id || null;
                    if (imdbId) {
                        logSuccess(`TMDB ${tmdbId} má aj IMDb ID: ${imdbId}.`);
                        const cineRes = await axios.get(`https://v3-cinemeta.strem.io/meta/${vlastnyTyp}/${imdbId}.json`, { timeout: 4000 }).catch(() => null);
                        if (vlastnyTyp === "series") miniserieDiely = dielyMiniserie(cineRes?.data?.meta?.videos);
                        if (cineRes?.data?.meta?.aliases) cineRes.data.meta.aliases.forEach(a => nazvy.add(decode(a).trim()));
                    }
                } catch (_) { /* IMDb enrichment is optional. */ }

                const wd = await ziskatWikidataInfo({ imdbId, tmdbId, typ: vlastnyTyp });
                const wdCs = pridajWikidataNazvy(nazvy, wd);
                wikidataQid = wd?.qid || null;
                if (!maCzPreklad && wdCs) titleCz = wdCs;
            } catch (error) {
                logError(`Zlyhalo TMDB fetch pre tmdbId=${tmdbId}`, error);
                return { nazvy: [], rok: null, meta: {}, imdbId: null };
            }

            const vysledokNazvy = [...nazvy].filter(Boolean).filter(t => !t.toLowerCase().startsWith("výsledky"));
            return {
                nazvy: vysledokNazvy,
                rok: yearStart,
                meta: { titleOriginal: titleOriginal || titleCz, titleCz, yearStart, yearEnd },
                imdbId,
                tmdbId,
                collection,
                miniserieDiely,
                wikidataQid
            };
        }

        // Runs in parallel with Cinemeta/TMDB; its result is cached for lib/csfd.js too.
        const wdPromise = ziskatWikidataInfo({ imdbId, typ: vlastnyTyp }).catch(() => null);

        const promises = [
            axios.get(`https://v3-cinemeta.strem.io/meta/${vlastnyTyp}/${imdbId}.json`, { timeout: 4000 }).catch(() => null)
        ];

        if (tmdbKey) {
            promises.push(
                axios.get(`https://api.themoviedb.org/3/find/${imdbId}`, { params: { api_key: tmdbKey, external_source: "imdb_id" }, timeout: 4000 }).catch(() => null)
            );
        }

        const [cineRes, tmdbRes] = await Promise.all(promises);

        if (cineRes && cineRes.data?.meta) {
            const m = cineRes.data.meta;
            if (m.name) {
                nazvy.add(decode(m.name).trim());
                titleCz = decode(m.name).trim();
            }
            if (m.original_name) {
                nazvy.add(decode(m.original_name).trim());
                if (!titleOriginal) titleOriginal = decode(m.original_name).trim();
            }
            if (m.aliases) m.aliases.forEach(a => nazvy.add(decode(a).trim()));

            if (vlastnyTyp === "series") miniserieDiely = dielyMiniserie(m.videos);

            if (m.year) {
                const r = parseYearRange(m.year);
                yearStart = r.yearStart;
                yearEnd = r.yearEnd;
            }
        }

        if (tmdbRes && tmdbRes.data) {
            if (vlastnyTyp === "series" && tmdbRes.data.tv_results?.length > 0) {
                const res = tmdbRes.data.tv_results[0];
                tmdbId = res.id;
                nazvy.add(res.name);
            } else if (vlastnyTyp === "movie" && tmdbRes.data.movie_results?.length > 0) {
                const res = tmdbRes.data.movie_results[0];
                tmdbId = res.id;
                nazvy.add(res.title);
            }
        }

        if (tmdbKey && tmdbId) {
            try {
                if (vlastnyTyp === "series") {
                    const det = await axios.get(`https://api.themoviedb.org/3/tv/${tmdbId}`, { params: { api_key: tmdbKey }, timeout: 4000 });
                    if (!titleOriginal && det.data?.original_name) titleOriginal = det.data.original_name;
                    if (!yearStart && det.data?.first_air_date) yearStart = parseInt(det.data.first_air_date.slice(0, 4));
                    if (!yearEnd && det.data?.last_air_date) yearEnd = parseInt(det.data.last_air_date.slice(0, 4));
                } else {
                    const det = await axios.get(`https://api.themoviedb.org/3/movie/${tmdbId}`, {
                        params: { api_key: tmdbKey },
                        timeout: 4000
                    });
                    collection = await ziskatKolekciuPreTmdbFilm(det.data, tmdbId, tmdbKey);
                    if (!titleOriginal && det.data?.original_title) titleOriginal = det.data.original_title;
                    if (!yearStart && det.data?.release_date) yearStart = parseInt(det.data.release_date.slice(0, 4));
                }

                const trans = await axios.get(`https://api.themoviedb.org/3/${tmdbTyp}/${tmdbId}/translations`, { params: { api_key: tmdbKey }, timeout: 4000 });
                if (trans.data?.translations) {
                    trans.data.translations.forEach(tr => {
                        const m = (tr.data || {}).title || (tr.data || {}).name;
                        if (m && ["cs", "sk", "en"].includes(tr.iso_639_1)) {
                            nazvy.add(m);
                            if (tr.iso_639_1 === "cs" && m) { titleCz = m; maCzPreklad = true; }
                        }
                    });
                }
            } catch (e) { /* ignore */ }
        }

        // TVDB fallback (nové SK/CZ relácie, ktoré TMDB nepozná)
        if (vlastnyTyp === "series" && tvdbKey) {
            if (tmdbId && tmdbKey) {
                try {
                    const extRes = await axios.get(`https://api.themoviedb.org/3/tv/${tmdbId}/external_ids`, { params: { api_key: tmdbKey }, timeout: 4000 });
                    const tvdbId = extRes.data?.tvdb_id;
                    if (tvdbId) await pridajTvdbNazvy(nazvy, tvdbId, tvdbKey);
                } catch (e) { logWarn(`TVDB fallback zlyhal pre TMDB ${tmdbId}`); }
            } else if (!tmdbId) {
                await pridajTvdbNazvyPodlaImdb(nazvy, imdbId, tvdbKey);
            }
        }

        // Posledný fallback: aspoň názov z IMDb suggestion API
        if (nazvy.size === 0) await pridajImdbSuggestionNazov(nazvy, imdbId);
        if (!titleCz && nazvy.size > 0) titleCz = [...nazvy][0];

        if (!titleOriginal) titleOriginal = titleCz;

        // Without a TMDB key (or without its Czech translation) Cinemeta gives
        // only the English title; Wikidata adds the Czech/Slovak one.
        const wd = await wdPromise;
        const wdCs = pridajWikidataNazvy(nazvy, wd);
        wikidataQid = wd?.qid || null;
        if (!maCzPreklad && wdCs) titleCz = wdCs;

        const vysledokNazvy = [...nazvy].filter(Boolean).filter(t => !t.toLowerCase().startsWith("výsledky"));
        return {
            nazvy: vysledokNazvy,
            rok: yearStart,
            meta: { titleOriginal, titleCz, yearStart, yearEnd },
            imdbId,
            tmdbId,
            collection,
            miniserieDiely,
            wikidataQid
        };
    });
}

module.exports = { dielyMiniserie, ziskatVsetkyNazvyARok, zostavKolekciuZDat };
