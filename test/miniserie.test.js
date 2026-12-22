const test = require("node:test");
const assert = require("node:assert/strict");

const { vyberSuborPreEpizodu } = require("../lib/stream-builder");
const { dielyMiniserie } = require("../lib/metadata");

const vyber = (nazvy, s, e, mini) => vyberSuborPreEpizodu(nazvy.map((path, index) => ({ path, index })), s, e, mini)?.path ?? null;

test("REGRESSION: Dinotopia E1-E3 (real SKTorrent file names)", () => {
    const f = [1, 2, 3].map(n => `Dinotopia E${n} (2002)(EN.CZ.SK)[1080p BluRay x265.Panda].mkv`);
    for (const s of [0, 1]) for (const e of [1, 2, 3]) assert.equal(vyber(f, s, e, s === 0), f[e - 1]);
    assert.equal(vyber(f, 1, 4), null);
});

test("miniseries parts are recognized in the usual CZ/SK/EN forms", () => {
    for (const tvar of ["Dinotopie #.avi", "Dinotopie - #.díl.avi", "Dinotopie #. část.avi", "Dinotopie díl #.avi", "Dinotopia Part #.mkv", "Dinotopie CD#.avi", "Dinotopia DVD#.avi", "0#.avi", "Dinotopie (miniserie)/Dinotopie #.avi", "Dinotopie mini-serie/Dinotopie #.avi"]) {
        const f = [1, 2, 3].map(n => tvar.replace("#", n));
        for (const e of [1, 2, 3]) assert.equal(vyber(f, 1, e), f[e - 1], tvar);
    }
});

test("loose part numbers are not used when unsure", () => {
    assert.equal(vyber(["Show S02E01.mkv", "Show 1.mkv"], 1, 1), null);
    // Another season or an ordinary special: the file does not say which season it is.
    assert.equal(vyber(["Show 1.mkv", "Show 2.mkv"], 2, 1), null);
    assert.equal(vyber(["Show 1.mkv", "Show 2.mkv"], 0, 1), null);
    assert.equal(vyber(["Show CZ DD5.1.mkv", "Bonus.mkv"], 1, 1), null);
    assert.equal(vyber(["A 1.avi", "B 1.avi"], 1, 1), null);
    assert.equal(vyber(["Dil 11.avi", "Dil 12.avi"], 1, 1), null);
});

test("Cinemeta specials that are really a miniseries", () => {
    const v = (season, episode, name) => ({ season, episode, name });
    assert.deepEqual(dielyMiniserie([v(0, 1, "Miniseries Episode 1"), v(0, 2, "Miniseries Episode 2"), v(0, 4, "Quest for the Ruby Sunstone"), v(1, 1, "Marooned")]), [1, 2]);
    assert.deepEqual(dielyMiniserie(undefined), []);
});

test("a number in one episode's title is not the episode number", () => {
    assert.equal(vyber(["Show 02 - A.avi", "Show 05 - Finale part 1.avi"], 1, 1), null);
    assert.equal(vyber(["Hlavni.mkv", "Bonus disc 1.mkv"], 1, 1), null);
});

test("a sample or bonus does not hide the episode", () => {
    const f = [["Dinotopia E1.mkv", 4e9], ["Dinotopia E1 sample.mkv", 1e7], ["Dinotopia E2.mkv", 4e9], ["Dinotopia bonus.mkv", 2e9], ["Rozhovor.mkv", 1e8]]
        .map(([path, length], index) => ({ path, index, length }));
    assert.equal(vyberSuborPreEpizodu(f, 1, 1)?.path, "Dinotopia E1.mkv");
});
