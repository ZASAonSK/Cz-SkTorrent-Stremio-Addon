const test = require("node:test");
const assert = require("node:assert/strict");

const { parsujVysledkyVyhladavania, extrahujTorrentId } = require("../lib/sktorrent");

// Pomocník: jeden riadok výsledku v štýle SKTorrent tabuľky. `href` sa dá
// meniť, aby sme pokryli rôzne tvary odkazu na detail.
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

test("extrahujTorrentId zvládne id aj s ďalšími parametrami za ním", () => {
    assert.equal(extrahujTorrentId("details.php?name=x&id=12345"), "12345");
    assert.equal(extrahujTorrentId("details.php?name=x&id=12345&active=0"), "12345");
    assert.equal(extrahujTorrentId("/torrent/details.php?id=777"), "777");
    assert.equal(extrahujTorrentId("https://sktorrent.eu/torrent/details.php?id=888&x=1"), "888");
    assert.equal(extrahujTorrentId("details.php?name=only"), null);
});

test("pôvodný markup (relatívny 'details.php') sa stále parsuje", () => {
    const html = stranka(riadok("details.php?name=asterix&id=111", "Asterix a Obelix Mise Kleopatra (2002)[1080p]"));
    const { torrents, loginWall } = parsujVysledkyVyhladavania(html);
    assert.equal(loginWall, false);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, "111");
    assert.equal(torrents[0].seeds, 24);
    assert.equal(torrents[0].size, "4.7 GB");
    assert.equal(torrents[0].downloadUrl, "https://sktorrent.eu/torrent/download.php?id=111");
});

test("REGRESIA: odkaz s cestou '/torrent/details.php' (pôvodný selektor by vrátil 0)", () => {
    const html = stranka(riadok("/torrent/details.php?name=asterix&id=222", "Asterix a Obelix Mise Kleopatra (2002)[2160p]"));
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, "222");
    assert.equal(torrents[0].downloadUrl, "https://sktorrent.eu/torrent/download.php?id=222");
});

test("REGRESIA: absolútny odkaz 'https://sktorrent.eu/torrent/details.php' sa parsuje", () => {
    const html = stranka(riadok("https://sktorrent.eu/torrent/details.php?name=asterix&id=333", "Asterix a Obelix Mise Kleopatra (2002)[CZ]"));
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, "333");
});

test("REGRESIA: id s ďalšími parametrami nerozbije download URL", () => {
    const html = stranka(riadok("details.php?name=x&id=444&active=0&order=data", "Nieco (2002)"));
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, "444");
    assert.equal(torrents[0].downloadUrl, "https://sktorrent.eu/torrent/download.php?id=444");
});

test("viac verzií jedného filmu = viac samostatných torrentov, bez duplikátov", () => {
    const html = stranka(
        riadok("details.php?id=10", "Asterix a Obelix Mise Kleopatra (2002)[2160p]", { seeds: 24 }),
        riadok("details.php?id=11", "Asterix a Obelix Mise Kleopatra (2002)[1080p]", { velkost: "8.1 GB", seeds: 7 }),
        riadok("details.php?id=12", "Asterix a Obelix Mise Kleopatra (2002)[SK]", { velkost: "2.7 GB", seeds: 9 })
    );
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 3);
    assert.deepEqual(torrents.map(t => t.id).sort(), ["10", "11", "12"]);
});

test("ne-filmové kategórie sa odfiltrujú, žánre sa zachytia", () => {
    const html = stranka(
        riadok("details.php?id=20", "Nejaka Hudba", { kategoria: "Hudba", zaner: "Pop" }),
        riadok("details.php?id=21", "Nejaky Film", { kategoria: "Filmy", zaner: "Erotický" })
    );
    const { torrents } = parsujVysledkyVyhladavania(html);
    assert.equal(torrents.length, 1);
    assert.equal(torrents[0].id, "21");
    assert.ok(torrents[0].zanre.includes("Erotický"));
});

test("expirovaná session (HTTP 200 + login form) sa rozpozná ako loginWall", () => {
    const loginHtml = `<html><body>
        <form action="/torrent/login.php" method="post">
            <input name="uid"><input name="pwd" type="password">
        </form></body></html>`;
    const { torrents, loginWall } = parsujVysledkyVyhladavania(loginHtml);
    assert.equal(loginWall, true);
    assert.equal(torrents.length, 0);
});

test("prázdny (ale platný) výsledok nie je login wall", () => {
    const html = `<html><body><table></table><p>Nič sa nenašlo</p></body></html>`;
    const { torrents, loginWall } = parsujVysledkyVyhladavania(html);
    assert.equal(loginWall, false);
    assert.equal(torrents.length, 0);
});
