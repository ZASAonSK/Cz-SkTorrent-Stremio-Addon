const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { parsujVysledkyVyhladavania, extrahujTorrentId } = require("../lib/sktorrent");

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

test("extrahujTorrentId handles an id with further parameters after it", () => {
    assert.equal(extrahujTorrentId("details.php?name=x&id=12345"), "12345");
    assert.equal(extrahujTorrentId("details.php?name=x&id=12345&active=0"), "12345");
    assert.equal(extrahujTorrentId("/torrent/details.php?id=777"), "777");
    assert.equal(extrahujTorrentId("https://sktorrent.eu/torrent/details.php?id=888&x=1"), "888");
    assert.equal(extrahujTorrentId("details.php?name=only"), null);
});

test("original markup (relative 'details.php') still parses", () => {
    const html = stranka(riadok("details.php?name=asterix&id=111", "Asterix a Obelix Mise Kleopatra (2002)[1080p]"));
    const { torrents, loginWall } = parsujVysledkyVyhladavania(html);
    assert.equal(loginWall, false);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, "111");
    assert.equal(torrents[0].seeds, 24);
    assert.equal(torrents[0].size, "4.7 GB");
    assert.equal(torrents[0].downloadUrl, "https://sktorrent.eu/torrent/download.php?id=111");
});

test("REGRESSION: a link with a path '/torrent/details.php' parses (old selector returned 0)", () => {
    const html = stranka(riadok("/torrent/details.php?name=asterix&id=222", "Asterix a Obelix Mise Kleopatra (2002)[2160p]"));
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, "222");
    assert.equal(torrents[0].downloadUrl, "https://sktorrent.eu/torrent/download.php?id=222");
});

test("REGRESSION: an absolute link 'https://sktorrent.eu/torrent/details.php' parses", () => {
    const html = stranka(riadok("https://sktorrent.eu/torrent/details.php?name=asterix&id=333", "Asterix a Obelix Mise Kleopatra (2002)[CZ]"));
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, "333");
});

test("REGRESSION: an id with further parameters does not break the download URL", () => {
    const html = stranka(riadok("details.php?name=x&id=444&active=0&order=data", "Nieco (2002)"));
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, "444");
    assert.equal(torrents[0].downloadUrl, "https://sktorrent.eu/torrent/download.php?id=444");
});

test("REGRESSION: details.php links without a thumbnail are ignored (the revert reason)", () => {
    // Sidebar / related / comment links point at details.php but carry no <img>.
    // The broad `a[href*="details.php"]` selector grabbed these as torrents,
    // their download.php returned HTML, and SOURCES came back empty. Requiring
    // the thumbnail keeps us on the genuine result row only.
    const html = `<html><body>
        <div><a href="details.php?name=novinka&id=900">Najnovšie torrenty</a></div>
        <table>${riadok("details.php?name=realny&id=101", "Realny Film (2002)")}</table>
        <div><a href="/torrent/details.php?name=suvisiace&id=901">Súvisiace tituly</a></div>
    </body></html>`;
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, "101");
    assert.deepEqual(torrents.map(t => t.id), ["101"]);
});

test("several versions of one movie = several separate torrents, no duplicates", () => {
    const html = stranka(
        riadok("details.php?id=10", "Asterix a Obelix Mise Kleopatra (2002)[2160p]", { seeds: 24 }),
        riadok("details.php?id=11", "Asterix a Obelix Mise Kleopatra (2002)[1080p]", { velkost: "8.1 GB", seeds: 7 }),
        riadok("details.php?id=12", "Asterix a Obelix Mise Kleopatra (2002)[SK]", { velkost: "2.7 GB", seeds: 9 })
    );
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 3);
    assert.deepEqual(torrents.map(t => t.id).sort(), ["10", "11", "12"]);
});

test("non-movie categories are filtered out, genres are captured", () => {
    const html = stranka(
        riadok("details.php?id=20", "Nejaka Hudba", { kategoria: "Hudba", zaner: "Pop" }),
        riadok("details.php?id=21", "Nejaky Film", { kategoria: "Filmy", zaner: "Erotický" })
    );
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, "21");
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

// End-to-end fixture: a full search-results page (results table + decoy
// sidebar/related/comment links to details.php without a thumbnail).
//
// NOTE: this fixture is reconstructed to mirror the real torrents_v2.php
// markup; it is not a byte-for-byte capture of a live response. Replace it with
// a genuine dump from an authenticated session when one is available.
test("fixture torrents_v2.sample.html: only thumbnail result rows are parsed", () => {
    const html = fs.readFileSync(path.join(__dirname, "fixtures", "torrents_v2.sample.html"), "utf8");
    const { torrents, loginWall } = parsujVysledkyVyhladavania(html);

    assert.equal(loginWall, false);
    // 101, 102, 103 are real movie rows; 104 is Hudba (filtered out);
    // 900, 901, 902 are decoy links without a thumbnail (must be ignored).
    assert.deepEqual(torrents.map(t => t.id).sort(), ["101", "102", "103"]);
    for (const t of torrents) {
        assert.match(t.downloadUrl, /^https:\/\/sktorrent\.eu\/torrent\/download\.php\?id=\d+$/);
        assert.ok(t.category.toLowerCase().includes("film"));
    }
    const uhd = torrents.find(t => t.id === "101");
    assert.equal(uhd.size, "24.7 GB");
    assert.equal(uhd.seeds, 31);
});
