const test = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");

const { ziskatWikidataKolekciu } = require("../lib/wikidata");
const { ziskatVsetkyNazvyARok } = require("../lib/metadata");

const cast = (id, n) => ({ mainsnak: { datavalue: { value: { id } } }, qualifiers: { P1545: [{ datavalue: { value: String(n) } }] } });
const text = (value) => ({ mainsnak: { datavalue: { value } } });
const label = (l) => Object.fromEntries(Object.entries(l).map(([k, value]) => [k, { value }]));
const ENTITY = {
    QS: { labels: label({ cs: "Matrix", en: "The Matrix series" }), claims: { P527: [cast("Q2", 2), cast("Q1", 1)] } },
    QDW: { labels: label({ en: "DreamWorks Animation feature" }), claims: {} },
    Q1: { labels: label({ mul: "The Matrix" }), claims: { P2529: [text("9499")] } }
};

// `serie`: P179 claims by film id. `chyba(params)` may throw.
function podvrhni(t, { serie = {}, chyba = () => {}, tmdb = null }) {
    const povodne = axios.get;
    t.after(() => { axios.get = povodne; });
    axios.get = async (url, { params = {} } = {}) => {
        chyba(params);
        if (/cinemeta/.test(url)) return { data: { meta: { name: "The Matrix Reloaded", year: "2003" } } };
        if (/themoviedb/.test(url)) return { data: tmdb(url) };
        if (params.action === "query") return { data: { query: { search: [{ title: `F${params.srsearch.match(/tt\d+/)[0]}`.replace(/^Ftt/, "Q") }] } } };
        if (params.action === "wbgetclaims") return { data: { claims: params.property === "P179" ? { P179: serie[params.entity] || [] } : {} } };
        return { data: { entities: { [params.ids]: ENTITY[params.ids] || { labels: {} } } } };
    };
}

test("Wikidata series: names, part number and the first part's ČSFD id; unrelated series skipped", async (t) => {
    podvrhni(t, { serie: { Q900: [cast("QDW", 7), cast("QS", 2)] } });
    const r = await ziskatWikidataKolekciu("Q900", ["The Matrix Reloaded"]);
    assert.equal(r.partNumber, 2);
    assert.deepEqual(r.nazvy, ["Matrix"]);
    assert.deepEqual(r.firstPart, { csfdId: "9499", title: null, originalTitle: "The Matrix" });
});

test("a failed series lookup is not cached", async (t) => {
    let vypadok = true;
    podvrhni(t, { serie: { Q901: [cast("QS", 2)] }, chyba: p => { if (vypadok && p.property === "P179") throw new Error("timeout"); } });
    assert.equal(await ziskatWikidataKolekciu("Q901", ["Matrix Reloaded"]), null);
    vypadok = false;
    assert.equal((await ziskatWikidataKolekciu("Q901", ["Matrix Reloaded"])).partNumber, 2);
});

test("every kind of failed series request is retried", async (t) => {
    const chybneTelo = { data: { error: { code: "too-busy" } } };
    const pripady = {
        "entity throws": p => { if (p.action === "wbgetentities") throw new Error("timeout"); },
        "entity error body": p => p.action === "wbgetentities" ? chybneTelo : null,
        "P179 error body": p => p.property === "P179" ? chybneTelo : null
    };
    let i = 0;
    for (const [nazov, zlyhaj] of Object.entries(pripady)) {
        const film = `Q92${i}`, seria = `QS2${i++}`;
        ENTITY[seria] = ENTITY.QS;
        podvrhni(t, { serie: { [film]: [cast(seria, 2)] } });
        const funguje = axios.get;
        axios.get = async (url, o) => zlyhaj(o.params) || funguje(url, o);
        assert.equal(await ziskatWikidataKolekciu(film, ["Matrix Reloaded"]), null, nazov);
        axios.get = funguje;
        assert.equal((await ziskatWikidataKolekciu(film, ["Matrix Reloaded"]))?.partNumber, 2, nazov);
    }
});

test("a series with only an English label stays cached", async (t) => {
    ENTITY.QEN = { labels: label({ en: "The Matrix series" }), claims: {} };
    podvrhni(t, { serie: { Q930: [cast("QEN", 2)] } });
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    assert.equal((await ziskatWikidataKolekciu("Q930", ["Matrix Reloaded"])).partNumber, 2);
    t.mock.timers.tick(3600 * 1000);
    axios.get = async () => { throw new Error("must not be called"); };
    assert.equal((await ziskatWikidataKolekciu("Q930", ["Matrix Reloaded"]))?.partNumber, 2);
});

test("metadata: a Wikidata outage during the first request does not stick", async (t) => {
    let vypadok = true;
    podvrhni(t, { serie: { Q9100009: [cast("QS", 2)] }, chyba: p => { if (vypadok && p.action === "query") throw new Error("timeout"); } });
    assert.equal((await ziskatVsetkyNazvyARok("tt9100009", "movie", null)).collection, null);
    vypadok = false;
    assert.equal((await ziskatVsetkyNazvyARok("tt9100009", "movie", null)).collection?.partNumber, 2);
});

test("tmdb: ids get the Wikidata collection and the miniseries parts too", async (t) => {
    const tmdb = url => /external_ids/.test(url) ? { imdb_id: /\/tv\//.test(url) ? "tt9100011" : "tt9100010" }
        : /translations/.test(url) ? { translations: [] }
        : { title: "The Matrix Reloaded", original_title: "The Matrix Reloaded", release_date: "2003-05-15", name: "Dinotopia", original_name: "Dinotopia", first_air_date: "2002-05-12" };
    podvrhni(t, { serie: { Q9100010: [cast("QS", 2)] }, tmdb });
    const zaklad = axios.get;
    axios.get = async (url, o) => /cinemeta.*series/.test(url)
        ? { data: { meta: { name: "Dinotopia", videos: [1, 2, 3].map(n => ({ season: 0, episode: n, name: `Miniseries Episode ${n}` })) } } }
        : zaklad(url, o);
    assert.equal((await ziskatVsetkyNazvyARok("tmdb:910010", "movie", "KEY")).collection?.partNumber, 2);
    assert.deepEqual((await ziskatVsetkyNazvyARok("tmdb:910011", "series", "KEY")).miniserieDiely, [1, 2, 3]);
});

test("a slow series lookup gives up at the time limit", async (t) => {
    podvrhni(t, {});
    axios.get = () => new Promise(() => {});
    assert.equal(await ziskatWikidataKolekciu("Q902", ["Matrix Reloaded"], 20), null);
});

test("metadata: Wikidata supplies the collection only when TMDB has none", async (t) => {
    let tmdbKolekciaFunguje = true;
    const tmdb = url => {
        if (/find/.test(url)) return { movie_results: [{ id: 604, title: "The Matrix Reloaded" }] };
        if (/collection/.test(url)) {
            if (!tmdbKolekciaFunguje) throw new Error("HTTP 500");
            return { id: 2344, name: "TMDB", parts: [{ id: 1, release_date: "1999-01-01" }, { id: 2, release_date: "2000-01-01" }, { id: 604, release_date: "2003-01-01" }] };
        }
        return { belongs_to_collection: { id: tmdbKolekciaFunguje ? 2344 : 2345, name: "TMDB" } };
    };
    podvrhni(t, { serie: { Q9100001: [cast("QS", 2)], Q9100002: [cast("QS", 2)], Q9100003: [cast("QS", 2)] }, tmdb });
    assert.equal((await ziskatVsetkyNazvyARok("tt9100001", "movie", null)).collection.firstPart.csfdId, "9499");
    assert.equal((await ziskatVsetkyNazvyARok("tt9100002", "movie", "KEY")).collection.partNumber, 3);
    tmdbKolekciaFunguje = false;
    assert.equal((await ziskatVsetkyNazvyARok("tt9100003", "movie", "KEY")).collection.partNumber, 2);
});
