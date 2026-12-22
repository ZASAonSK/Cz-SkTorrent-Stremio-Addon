const bencode = require("bncode");
const cheerio = require("cheerio");
const crypto = require("crypto");
const { logApi, logError, logInfo, logSuccess, logWarn, withCache } = require("./common");

const BASE_URL = "https://sktorrent.eu";
const SEARCH_URL = `${BASE_URL}/torrent/torrents_v2.php`;
const CSFD_MAX_PAGES = Math.max(1, parseInt(process.env.CSFD_MAX_PAGES || "20", 10) || 20);

// Extract the torrent id from a details link. On SKTorrent the id is the
// torrent infohash (a hex string such as "a544af12...6c"), NOT a numeric id,
// and the link may carry other parameters. We capture the whole id value up to
// the next separator with a regex: a digits-only pattern (\d+) would drop ids
// that start with a letter and truncate the rest at the first non-digit, which
// is exactly what produced empty results and HTML (not .torrent) downloads.
function extrahujTorrentId(href) {
    if (!href) return null;
    const m = String(href).match(/[?&]id=([^&#]+)/);
    return m ? m[1] : null;
}

// On an invalid/expired session the tracker does not reply with 401 but with
// HTTP 200 + the login page. Without this detection it would surface as
// "no torrents" for every single movie.
function jePrihlasovaciaStranka($) {
    if ($('a[href*="details.php"]').length > 0) return false;
    return $('form[action*="login.php"]').length > 0 ||
        $('input[name="pwd"]').length > 0 ||
        $('input[name="password"]').length > 0;
}

// SKTorrent throttles searching: after roughly 30 searches a minute it answers
// with a short plain-text page instead of results, and if the client keeps
// going it starts returning HTTP 403 for a few minutes. Without this check the
// throttle page parses as "0 results" and the user sees "no torrents found".
function jeObmedzenieVyhladavania(html) {
    return /prilis\s+vela\s+vyhladavani/i.test(String(html || "").slice(0, 2000));
}

// Pure parsing of the search-results HTML, decoupled from the HTTP layer so it
// can be tested offline (without a SKTorrent session).
//
// We anchor on the result row's preview thumbnail: `a[href*="details.php"] img`.
// The thumbnail only renders inside a genuine result row, so this ignores stray
// details.php links elsewhere on the page (sidebar "newest" boxes, related or
// comment links) that are not downloadable torrents and would otherwise yield
// bogus ids whose download.php returns HTML instead of a .torrent file.
//
// Compared with the original `a[href^="details.php"] img`, matching with `*=`
// plus a regex id keeps parsing robust to link shape (relative "details.php",
// path "/torrent/details.php" or an absolute URL) and to parameter order,
// while the required <img> keeps us on the real result rows only.
function parsujVysledkyVyhladavania(html) {
    if (jeObmedzenieVyhladavania(html)) {
        return { torrents: [], loginWall: false, rateLimited: true };
    }

    const $ = cheerio.load(html);

    if (jePrihlasovaciaStranka($)) {
        return { torrents: [], loginWall: true };
    }

    const torrents = [];
    const videnieIds = new Set();

    $('a[href*="details.php"] img').each((i, img) => {
        const rodic = $(img).closest("a");
        const odkaz = rodic.attr("href") || "";
        const torrentId = extrahujTorrentId(odkaz);
        if (!torrentId || videnieIds.has(torrentId)) return;

        // Row cell around the link. Fall back to the row / parent in case the
        // tracker switches from a table to a div layout.
        let bunka = rodic.closest("td");
        if (bunka.length === 0) bunka = rodic.closest("tr");
        if (bunka.length === 0) bunka = rodic.parent();

        const text = bunka.text().replace(/\s+/g, " ").trim();

        // Name: the thumbnail link's title, else its text, else the title of
        // any details link in the cell.
        let nazov = (rodic.attr("title") || rodic.text() || "").trim();
        if (!nazov) {
            bunka.find('a[href*="details.php"]').each((j, el) => {
                if (nazov) return;
                nazov = ($(el).attr("title") || "").trim();
            });
        }

        const kategoria = bunka.find("b").first().text().trim();
        const velkostMatch = text.match(/Velkost\s([^|]+)/i);
        const seedMatch = text.match(/Odosielaju\s*:\s*(\d+)/i);

        // Torrent genres (for the 18+ filter: the category may be "Filmy" while
        // the genre is "Erotický").
        const zanre = [];
        bunka.find('a[href*="zaner="]').each((j, el) => {
            const t = $(el).text().trim();
            if (t) zanre.push(t);
        });

        if (!kategoria.toLowerCase().includes("film") && !kategoria.toLowerCase().includes("seri") &&
            !kategoria.toLowerCase().includes("dokum") && !kategoria.toLowerCase().includes("tv")) return;

        videnieIds.add(torrentId);
        torrents.push({
            name: nazov, id: torrentId,
            size: velkostMatch ? velkostMatch[1].trim() : "?",
            seeds: seedMatch ? parseInt(seedMatch[1]) : 0,
            category: kategoria,
            zanre,
            downloadUrl: `${BASE_URL}/torrent/download.php?id=${torrentId}`
        });
    });

    return { torrents, loginWall: false };
}

// userKey = hash uid: výsledky závisia od SKTorrent session (VIP, 18+), cache sa nesmie zdieľať medzi používateľmi
async function hladatTorrenty(dotaz, userAxios, maxPages = 1, userKey = "") {
    if (!dotaz || dotaz.trim().length < 2) return [];

    const skutocneMaxPages = dotaz.includes("csfd.cz") ? Math.max(maxPages, CSFD_MAX_PAGES) : maxPages;

    return withCache(`search_paged_${userKey}_${skutocneMaxPages}:${dotaz}`, 600000, async () => {
        logApi(`Searching SKTorrent for: "${dotaz}" (Max pages: ${skutocneMaxPages})`);

        let vsetkyVysledky = [];
        let chybaVyhladavania = null;
        const videnieIds = new Set();

        for (let page = 0; page < skutocneMaxPages; page++) {
            try {
                logInfo(`Fetching page ${page} for query: ${dotaz}`);
                const res = await userAxios.get(SEARCH_URL, {
                    params: {
                        search: dotaz,
                        category: 0,
                        active: 0,
                        order: 'data',
                        by: 'DESC',
                        page: page
                    }
                });

                const { torrents: najdene, loginWall, rateLimited } = parsujVysledkyVyhladavania(res.data);

                if (rateLimited) {
                    logWarn(`SKTorrent obmedzil vyhľadávanie (príliš veľa hľadaní) pre: "${dotaz}"`);
                    chybaVyhladavania = "SKTorrent dočasne obmedzil vyhľadávanie (príliš veľa hľadaní za krátky čas). Skús to znova o minútu.";
                    break;
                }

                if (loginWall) {
                    logWarn(`SKTorrent vrátil prihlasovaciu stránku (expirovaná session) pre: "${dotaz}"`);
                    chybaVyhladavania = "SKTorrent session vypršala alebo je neplatná. Prihlás sa znova v konfigurácii doplnku.";
                    break;
                }

                let najdeneNaStranke = 0;
                for (const t of najdene) {
                    if (videnieIds.has(t.id)) continue;
                    videnieIds.add(t.id);
                    vsetkyVysledky.push(t);
                    najdeneNaStranke++;
                }

                logSuccess(`Found ${najdeneNaStranke} torrents on page ${page}`);
                if (najdeneNaStranke < 10) {
                    logInfo(`Reached end of search results at page ${page}.`);
                    break;
                }
            } catch (chyba) {
                logError(`SKTorrent search failed on page ${page} for: "${dotaz}"`, chyba);
                const status = chyba.response?.status;
                if (status === 429) {
                    chybaVyhladavania = "SKTorrent dočasne obmedzil vyhľadávanie (príliš veľa hľadaní za krátky čas). Skús to znova o minútu.";
                } else if (status === 403) {
                    // Also what SKTorrent returns for a few minutes after too many searches.
                    chybaVyhladavania = "SKTorrent odmietol prístup (HTTP 403). Najčastejšie ide o dočasné zablokovanie po príliš veľa hľadaniach, skús to o pár minút. Ak to pretrváva, skontroluj prihlasovacie údaje.";
                } else if (status === 401) {
                    chybaVyhladavania = "SKTorrent odmietol prístup. Skontroluj prihlasovacie údaje alebo či účet nemá obmedzenie.";
                } else if (chyba.code === "ECONNABORTED" || /timeout/i.test(String(chyba.message || ""))) {
                    chybaVyhladavania = "SKTorrent neodpovedal včas. Skús to znova o chvíľu.";
                } else {
                    chybaVyhladavania = "Nepodarilo sa spojiť so SKTorrentom. Skús to znova o chvíľu.";
                }
                break;
            }
        }

        const vysledky = vsetkyVysledky.sort((a, b) => b.seeds - a.seeds);
        // Diagnostika je zámerne na poli: nemení verejné API vyhľadávača ani testovacie mocky.
        if (chybaVyhladavania) vysledky.searchError = chybaVyhladavania;
        return vysledky;
    });
}

function torrentValueToString(value) {
    if (!value) return null;
    if (Buffer.isBuffer(value)) return value.toString();
    if (typeof value === "string") return value;
    return String(value);
}

function extractTorrentTrackers(torrent) {
    const trackers = [];
    const addTracker = (value) => {
        const tracker = torrentValueToString(value);
        if (tracker && /^(https?|udp):\/\//i.test(tracker)) trackers.push(tracker);
    };
    addTracker(torrent.announce);
    const announceList = torrent["announce-list"];
    if (Array.isArray(announceList)) announceList.flat(Infinity).forEach(addTracker);
    return [...new Set(trackers)];
}

async function stiahnutTorrentData(url, userAxios, userKey = "anon") {
    // userKey v kľúči: .torrent obsahuje osobný passkey (pid) v announce URL,
    // takže sa nesmie zdieľať medzi používateľmi jednej inštancie.
    return withCache(`torrent_${userKey}:${url}`, 86400000, async () => {
        logApi(`Downloading .torrent file from: ${url}`);
        try {
            const res = await userAxios.get(url, { responseType: "arraybuffer" });
            const bufferString = res.data.toString("utf8", 0, 50);
            if (bufferString.includes("<html") || bufferString.includes("<!DOC")) {
                logWarn(`Received HTML instead of .torrent file from ${url}`);
                return null;
            }

            const torrent = bencode.decode(res.data);
            const info = bencode.encode(torrent.info);
            const infoHash = crypto.createHash("sha1").update(info).digest("hex");
            const trackers = extractTorrentTrackers(torrent);

            let subory = [];
            if (torrent.info.files) {
                subory = torrent.info.files.map((file, index) => {
                    const cesta = (file["path.utf-8"] || file.path || []).map(p => p.toString()).join("/");
                    const length = Number(file.length || 0);
                    return { path: cesta, index, length };
                });
            } else {
                const nazov = (torrent.info["name.utf-8"] || torrent.info.name || "").toString();
                const length = Number(torrent.info.length || 0);
                subory = [{ path: nazov, index: 0, length }];
            }

            logSuccess(`Successfully parsed .torrent (Hash: ${infoHash}) from ${url}`);
            return { infoHash, files: subory, trackers, isPrivate: Number(torrent.info?.private) === 1 };
        } catch (chyba) {
            logError(`Failed to download/parse .torrent from ${url}`, chyba);
            return null;
        }
    });
}

async function stiahnutSurovyTorrent(url, userAxios, userKey = "anon") {
    return withCache(`rawtorrent_${userKey}:${url}`, 86400000, async () => {
        try {
            const res = await userAxios.get(url, { responseType: "arraybuffer" });
            const bufferString = res.data.toString("utf8", 0, 50);
            if (bufferString.includes("<html") || bufferString.includes("<!DOC")) return null;
            return res.data;
        } catch (chyba) {
            return null;
        }
    });
}

module.exports = { hladatTorrenty, stiahnutSurovyTorrent, stiahnutTorrentData, parsujVysledkyVyhladavania, extrahujTorrentId, jeObmedzenieVyhladavania };
