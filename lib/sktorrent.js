const bencode = require("bncode");
const cheerio = require("cheerio");
const crypto = require("crypto");
const { logApi, logError, logInfo, logSuccess, logWarn, withCache } = require("./common");

const BASE_URL = "https://sktorrent.eu";
const SEARCH_URL = `${BASE_URL}/torrent/torrents_v2.php`;
const CSFD_MAX_PAGES = Math.max(1, parseInt(process.env.CSFD_MAX_PAGES || "20", 10) || 20);

// Z odkazu na detail torrentu vytiahne numerické id. SKTorrent môže odkaz
// vrátiť v rôznych tvaroch a s viacerými parametrami
// ("details.php?name=...&id=12345&active=0"), preto id hľadáme regexom,
// nie cez split("id=").pop() (ten by vrátil "12345&active=0" a rozbil by
// download URL).
function extrahujTorrentId(href) {
    if (!href) return null;
    const m = String(href).match(/[?&]id=(\d+)/);
    return m ? m[1] : null;
}

// Tracker pri neplatnej / expirovanej session nevráti 401, ale HTTP 200 +
// prihlasovaciu stránku. Bez tejto detekcie by sa to prejavilo ako
// "žiadne torrenty" pri KAŽDOM filme.
function jePrihlasovaciaStranka($) {
    if ($('a[href*="details.php"]').length > 0) return false;
    return $('form[action*="login.php"]').length > 0 ||
        $('input[name="pwd"]').length > 0 ||
        $('input[name="password"]').length > 0;
}

// Čisté parsovanie HTML výsledkov vyhľadávania — oddelené od HTTP vrstvy,
// aby sa dalo testovať offline (bez SKTorrent session).
//
// Pôvodný selektor `a[href^="details.php"] img` vyžadoval, aby odkaz ZAČÍNAL
// presne reťazcom "details.php" a obsahoval <img>. Po zmene markupu
// (relatívne "./details.php", s cestou "/torrent/details.php" alebo absolútne
// "https://sktorrent.eu/torrent/details.php", prípadne odstránený náhľad)
// prestal zachytávať čokoľvek → 0 výsledkov pri každom filme. Preto teraz
// hľadáme podľa `href*="details.php"` a riadok identifikujeme cez id torrentu.
function parsujVysledkyVyhladavania(html) {
    const $ = cheerio.load(html);

    if (jePrihlasovaciaStranka($)) {
        return { torrents: [], loginWall: true };
    }

    const torrents = [];
    const videnieIds = new Set();

    $('a[href*="details.php"]').each((i, a) => {
        const odkaz = $(a).attr("href") || "";
        const torrentId = extrahujTorrentId(odkaz);
        if (!torrentId || videnieIds.has(torrentId)) return;

        // Bunka riadku: td okolo odkazu. Fallback na riadok / rodiča, keby
        // SKTorrent prešiel z tabuľkového na div-layout.
        let bunka = $(a).closest("td");
        if (bunka.length === 0) bunka = $(a).closest("tr");
        if (bunka.length === 0) bunka = $(a).parent();

        const text = bunka.text().replace(/\s+/g, " ").trim();

        // Názov: title odkazu (náhľadový odkaz ho má), inak text odkazu,
        // inak title ľubovoľného details odkazu v bunke.
        let nazov = ($(a).attr("title") || $(a).text() || "").trim();
        if (!nazov) {
            bunka.find('a[href*="details.php"]').each((j, el) => {
                if (nazov) return;
                nazov = ($(el).attr("title") || "").trim();
            });
        }

        const kategoria = bunka.find("b").first().text().trim();
        const velkostMatch = text.match(/Velkost\s([^|]+)/i);
        const seedMatch = text.match(/Odosielaju\s*:\s*(\d+)/i);

        // Žánre torrentu (pre 18+ filter: kategória môže byť "Filmy", ale žáner "Erotický")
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

                const { torrents: najdene, loginWall } = parsujVysledkyVyhladavania(res.data);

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
                if (status === 401 || status === 403) {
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

module.exports = { hladatTorrenty, stiahnutSurovyTorrent, stiahnutTorrentData, parsujVysledkyVyhladavania, extrahujTorrentId };
