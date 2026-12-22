const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { parsujVysledkyVyhladavania, extrahujTorrentId, hladatTorrenty } = require("../lib/sktorrent");

// On SKTorrent the torrent id is the infohash (40 hex chars), e.g. one that
// starts with a letter. The digits-only regex from the reverted PR dropped
// these entirely (letter start -> no match) or truncated them (digit start ->
// matched only the leading digits), which is what caused empty/HTML downloads.
const HASH_LETTER = "a544af123662c61ae0664b4d41457639d24ed7f1"; // starts with 'a'
const HASH_DIGIT = "16b2f4289dade3409ad6bcbaf44fd766f7889c26"; // starts with '16'

// Helper: one result row in the SKTorrent table style. `href` is tunable so we
// can cover the different shapes the detail link can take. The row always
// carries the preview thumbnail (<img>), because that is what the parser
// anchors on.
function riadok(href, nazov, { kategoria = "Filmy", velkost = "4.7 GB", seeds = 24, zaner = "Komédia" } = {}) {
    return `
    <tr><td>
        <a href="${href}" title="${nazov}"><img src="/n.png"></a>
        <b>${kategoria}</b><br>
        <a href="details.php?${href.split("?")[1] || ""}">${nazov}</a><br>
        <a href="torrents_v2.php?zaner=${encodeURIComponent(zaner)}">${zaner}</a>
        Velkost ${velkost} | Odosielaju : ${seeds} | Stahuju : 1
    </td></tr>`;
}

function stranka(...riadky) {
    return `<html><body><table>${riadky.join("")}</table></body></html>`;
}

test("extrahujTorrentId returns the full infohash id, not just leading digits", () => {
    assert.equal(extrahujTorrentId(`details.php?name=x&id=${HASH_DIGIT}`), HASH_DIGIT);
    assert.equal(extrahujTorrentId(`details.php?name=x&id=${HASH_LETTER}`), HASH_LETTER);
    assert.equal(extrahujTorrentId("/torrent/details.php?id=777"), "777");
    assert.equal(extrahujTorrentId("https://sktorrent.eu/torrent/details.php?id=888&x=1"), "888");
    // id followed by further parameters must not swallow them
    assert.equal(extrahujTorrentId("details.php?name=x&id=12345&active=0"), "12345");
    assert.equal(extrahujTorrentId("details.php?name=only"), null);
});

test("REGRESSION: an infohash id that starts with a letter is not dropped", () => {
    const html = stranka(riadok(`details.php?name=film&id=${HASH_LETTER}`, "Nejaky Film (2002)"));
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, HASH_LETTER);
    assert.equal(torrents[0].downloadUrl, `https://sktorrent.eu/torrent/download.php?id=${HASH_LETTER}`);
});

test("REGRESSION: an infohash id that starts with digits is not truncated", () => {
    const html = stranka(riadok(`details.php?name=film&id=${HASH_DIGIT}`, "Iny Film (2002)"));
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, HASH_DIGIT);
    assert.equal(torrents[0].downloadUrl, `https://sktorrent.eu/torrent/download.php?id=${HASH_DIGIT}`);
});

test("original markup (relative 'details.php') still parses", () => {
    const html = stranka(riadok(`details.php?name=asterix&id=${HASH_DIGIT}`, "Asterix a Obelix (2002)[1080p]"));
    const { torrents, loginWall } = parsujVysledkyVyhladavania(html);
    assert.equal(loginWall, false);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, HASH_DIGIT);
    assert.equal(torrents[0].seeds, 24);
    assert.equal(torrents[0].size, "4.7 GB");
});

test("REGRESSION: a link with a path '/torrent/details.php' parses (old selector returned 0)", () => {
    const html = stranka(riadok(`/torrent/details.php?name=asterix&id=${HASH_DIGIT}`, "Asterix (2002)[2160p]"));
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, HASH_DIGIT);
});

test("REGRESSION: an absolute link 'https://sktorrent.eu/torrent/details.php' parses", () => {
    const html = stranka(riadok(`https://sktorrent.eu/torrent/details.php?name=asterix&id=${HASH_LETTER}`, "Asterix (2002)[CZ]"));
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, HASH_LETTER);
});

test("REGRESSION: details.php links without a thumbnail are ignored (the revert reason)", () => {
    // Sidebar / related / comment links point at details.php but carry no <img>.
    // The broad `a[href*="details.php"]` selector grabbed these as torrents,
    // their download.php returned HTML, and SOURCES came back empty. Requiring
    // the thumbnail keeps us on the genuine result row only.
    const html = `<html><body>
        <div><a href="details.php?name=novinka&id=deadbeefdeadbeefdeadbeefdeadbeefdeadbeef">Najnovšie torrenty</a></div>
        <table>${riadok(`details.php?name=realny&id=${HASH_LETTER}`, "Realny Film (2002)")}</table>
        <div><a href="/torrent/details.php?name=suvisiace&id=cafebabecafebabecafebabecafebabecafebabe">Súvisiace tituly</a></div>
    </body></html>`;
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.deepEqual(torrents.map(t => t.id), [HASH_LETTER]);
});

test("several versions of one movie = several separate torrents, no duplicates", () => {
    const a = "aaa0000000000000000000000000000000000001";
    const b = "bbb0000000000000000000000000000000000002";
    const c = "ccc0000000000000000000000000000000000003";
    const html = stranka(
        riadok(`details.php?id=${a}`, "Asterix (2002)[2160p]", { seeds: 24 }),
        riadok(`details.php?id=${b}`, "Asterix (2002)[1080p]", { velkost: "8.1 GB", seeds: 7 }),
        riadok(`details.php?id=${c}`, "Asterix (2002)[SK]", { velkost: "2.7 GB", seeds: 9 })
    );
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 3);
    assert.deepEqual(torrents.map(t => t.id).sort(), [a, b, c].sort());
});

test("non-movie categories are filtered out, genres are captured", () => {
    const html = stranka(
        riadok(`details.php?id=${HASH_DIGIT}`, "Nejaka Hudba", { kategoria: "Hudba", zaner: "Pop" }),
        riadok(`details.php?id=${HASH_LETTER}`, "Nejaky Film", { kategoria: "Filmy", zaner: "Erotický" })
    );
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, HASH_LETTER);
    assert.ok(torrents[0].zanre.includes("Erotický"));
});

test("an expired session (HTTP 200 + login form) is recognized as loginWall", () => {
    const loginHtml = `<html><body>
        <form action="/torrent/login.php" method="post">
            <input name="uid"><input name="pwd" type="password">
        </form></body></html>`;
    const { torrents, loginWall } = parsujVysledkyVyhladavania(loginHtml);
    assert.equal(loginWall, true);
    assert.equal(torrents.length, 0);
});

test("an empty (but valid) result is not a login wall", () => {
    const html = `<html><body><table></table><p>Nič sa nenašlo</p></body></html>`;
    const { torrents, loginWall } = parsujVysledkyVyhladavania(html);
    assert.equal(loginWall, false);
    assert.equal(torrents.length, 0);
});

// End-to-end against the real torrents_v2.php markup (anonymized capture):
// nested tables, 3 cells per row, lazy-loaded <img class="lozad" data-src>,
// infohash ids, category in the cell's first <b>.
test("fixture torrents_v2.sample.html: parses real markup with infohash ids", () => {
    const html = fs.readFileSync(path.join(__dirname, "fixtures", "torrents_v2.sample.html"), "utf8");
    const { torrents, loginWall } = parsujVysledkyVyhladavania(html);

    assert.equal(loginWall, false);

    // Three movie/series rows pass; the "Ostatní" (subtitles) row is filtered.
    const expected = [
        "16b2f4289dade3409ad6bcbaf44fd766f7889c26", // Filmy CZ/SK dabing
        "a544af123662c61ae0664b4d41457639d24ed7f1", // UHD Filmy (id starts with a letter!)
        "6cd8d9c318182ea01857331f7cee7bc8b0740384", // Seriál
    ];
    assert.deepEqual(torrents.map(t => t.id).sort(), [...expected].sort());

    // Every id is the full 40-char infohash and feeds a well-formed download URL.
    for (const t of torrents) {
        assert.match(t.id, /^[0-9a-f]{40}$/);
        assert.equal(t.downloadUrl, `https://sktorrent.eu/torrent/download.php?id=${t.id}`);
        assert.ok(/film|seri/.test(t.category.toLowerCase()));
    }

    const uhd = torrents.find(t => t.id === "a544af123662c61ae0664b4d41457639d24ed7f1");
    assert.equal(uhd.size, "76.8 GB");
    assert.equal(uhd.seeds, 25);
    assert.ok(uhd.zanre.includes("Fantasy"));

    const film = torrents.find(t => t.id === "16b2f4289dade3409ad6bcbaf44fd766f7889c26");
    assert.deepEqual(film.zanre, ["Dobrodruzny", "Komedie"]);
});

// SKTorrent throttles searching (roughly 30 searches a minute). The reply is
// this exact short plain-text body (captured 2026-12), then HTTP 403 for a few
// minutes if the client keeps searching.
const OBMEDZENIE = "Prilis vela vyhladavani. Skus to o chvilu.";

test("the search-throttle reply is recognized, not parsed as an empty result", () => {
    const vysledok = parsujVysledkyVyhladavania(OBMEDZENIE);
    assert.equal(vysledok.rateLimited, true);
    assert.equal(vysledok.loginWall, false);
    assert.equal(vysledok.torrents.length, 0);
    assert.equal(parsujVysledkyVyhladavania(stranka()).rateLimited, undefined);
});

test("a throttled search reports why instead of 'no torrents found'", async () => {
    const userAxios = { get: async () => ({ status: 200, data: OBMEDZENIE }) };
    const vysledky = await hladatTorrenty("throttle-test-query", userAxios, 2, "test");
    assert.equal(vysledky.length, 0);
    assert.match(vysledky.searchError, /obmedzil vyhľadávanie/);
});

test("HTTP 403 mentions the temporary block after too many searches", async () => {
    const userAxios = { get: async () => { const e = new Error("Request failed with status code 403"); e.response = { status: 403 }; throw e; } };
    const vysledky = await hladatTorrenty("forbidden-test-query", userAxios, 2, "test");
    assert.equal(vysledky.length, 0);
    assert.match(vysledky.searchError, /HTTP 403/);
});

test("HTTP 429 is reported as the search throttle", async () => {
    const userAxios = { get: async () => { const e = new Error("Request failed with status code 429"); e.response = { status: 429 }; throw e; } };
    const vysledky = await hladatTorrenty("too-many-test-query", userAxios, 2, "test");
    assert.equal(vysledky.length, 0);
    assert.match(vysledky.searchError, /obmedzil vyhľadávanie/);
});
