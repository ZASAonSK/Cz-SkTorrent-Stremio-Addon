const test = require("node:test");
const assert = require("node:assert/strict");

const { zistiDielAFranchise, parsujKolekciu, kolekciaObsahujeDiel } = require("../lib/collection-matcher");
const { movieTorrentMatches, vyfiltrujMovieTorrenty, vyberFilmovySubor } = require("../lib/movie-matcher");
const { zostavKolekciuZDat } = require("../lib/metadata");

test("franchise base title comes from the numbered CZ/SK title and survives both spellings", () => {
    const meta = {
        titleOriginal: "2 Fast 2 Furious",
        titleCz: "Rychle a zběsile 2",
        yearStart: 2003
    };
    const r = zistiDielAFranchise(null, meta, ["Rychle a zběsile 2", "2 Fast 2 Furious", "Rýchlo a zbesilo 2"]);
    assert.equal(r.diel, 2);
    assert.equal(r.zakladneNazvy[0], "Rychle a zbesile");
    assert.ok(r.zakladneNazvy.includes("Rychlo a zbesilo"));
    assert.ok(!r.zakladneNazvy.some(z => /2\s*$/.test(z)));
});

test("TMDB collection gives the part number even when the title has no number", () => {
    const collection = {
        id: 10,
        name: "Fast & Furious Collection",
        partNumber: 2,
        firstPart: { tmdbId: "1001", title: "Fast & Furious", originalTitle: "Fast & Furious", year: 2001 }
    };
    const r = zistiDielAFranchise(collection, { titleOriginal: "2 Fast 2 Furious", titleCz: "Rychle a zběsile 2", yearStart: 2003 }, []);
    assert.equal(r.diel, 2);
    assert.equal(r.zakladneNazvy[0], "Rychle a zbesile");
    assert.ok(r.zakladneNazvy.includes("Fast & Furious"));
});

test("subtitled sequel uses the part before the colon as the franchise base", () => {
    const collection = {
        id: 119,
        name: "The Lord of the Rings Collection",
        partNumber: 2,
        firstPart: { tmdbId: "120", title: "The Lord of the Rings: The Fellowship of the Ring", year: 2001 }
    };
    const meta = {
        titleOriginal: "The Lord of the Rings: The Two Towers",
        titleCz: "Pán prstenů: Dvě věže",
        yearStart: 2002
    };
    const r = zistiDielAFranchise(collection, meta, ["Pán prstenů: Dvě věže"]);
    assert.equal(r.diel, 2);
    assert.equal(r.zakladneNazvy[0], "Pan prstenu");
    assert.ok(r.zakladneNazvy.includes("The Lord of the Rings"));
});

test("Roman numeral sequels are recognized (Kmotr II / The Godfather Part II)", () => {
    const r = zistiDielAFranchise(null, { titleCz: "Kmotr II", titleOriginal: "The Godfather Part II" }, ["Kmotr II", "The Godfather Part II"]);
    assert.equal(r.diel, 2);
    assert.equal(r.zakladneNazvy[0], "Kmotr");
    assert.ok(r.zakladneNazvy.includes("The Godfather"));

    const en = zistiDielAFranchise(null, { titleOriginal: "The Godfather Part II" }, ["The Godfather Part II"]);
    assert.equal(en.diel, 2);
    assert.equal(en.zakladneNazvy[0], "The Godfather");
});

test("first part does not trigger a franchise collection search", () => {
    const r = zistiDielAFranchise(
        { name: "Fast & Furious Collection", partNumber: 1, firstPart: null },
        { titleCz: "Rychle a zběsile", titleOriginal: "The Fast and the Furious" },
        []
    );
    assert.equal(r.diel, null);
    assert.deepEqual(r.zakladneNazvy, []);
});

test("collection torrent names are recognized with ranges, pack words and part numbers", () => {
    const pack = "Stiahni si Filmy Rychle a zbesile 1-8 (2001-2021)(CZ)[1080p][HEVC]";
    assert.equal(kolekciaObsahujeDiel(pack, 1), true);
    assert.equal(kolekciaObsahujeDiel(pack, 2), true);
    assert.equal(kolekciaObsahujeDiel(pack, 8), true);
    assert.equal(kolekciaObsahujeDiel(pack, 9), false);

    const matrix = "Stiahni si Filmy Matrix 1-3 filmy / The Matrix 1-3 movie (1999-2003)(CZ/EN)[1080p]";
    assert.equal(kolekciaObsahujeDiel(matrix, 2), true);
    assert.equal(kolekciaObsahujeDiel(matrix, 4), false);

    const kmotr = "Stiahni si Filmy Kmotr 1.-3. filmů (1972-1990)(CZ)[1080p]";
    assert.equal(kolekciaObsahujeDiel(kmotr, 2), true);
    assert.equal(kolekciaObsahujeDiel(kmotr, 4), false);
});

test("ordinary single-film torrents are never treated as a collection", () => {
    assert.equal(kolekciaObsahujeDiel("Stiahni si Filmy Rychle a zbesile 2 (2003)(CZ)[1080p]", 2), false);
    assert.equal(kolekciaObsahujeDiel("Stiahni si Filmy Rychle a zbesile 2 (2003)(CZ)[1080p]", 1), false);
    assert.equal(kolekciaObsahujeDiel("Stiahni si Filmy Kmotr 2 (1974)(CZ)[1080p]", 2), false);
    assert.equal(parsujKolekciu("Stiahni si Filmy Rychle a zbesile 2 (2003)(CZ)[1080p]").jeKolekcia, false);
});

test("counts, years, resolution and audio channels do not look like part numbers", () => {
    assert.equal(kolekciaObsahujeDiel("Stiahni si Filmy Rychle a zbesile Kolekce 8 filmu (2001-2021)(CZ)[1080p] DDP 5.1", 2), true);
    assert.equal(kolekciaObsahujeDiel("Stiahni si Filmy Rychle a zbesile Kolekce 8 filmu (2001-2021)(CZ)[1080p] DDP 5.1", 9), true);
    assert.equal(kolekciaObsahujeDiel("Stiahni si Filmy Rychle a zbesile Kolekce (2001-2021)(CZ)[1080p] HDR10", 2), true);
    assert.equal(kolekciaObsahujeDiel("Stiahni si Filmy Rychle a zbesile Kolekce 2 (2001-2021)(CZ)[1080p]", 3), false);
    // Bežné technické tokeny (DDP5.1 bez medzery, 10bit, 8 filmů) nesmú vyzerať ako diel.
    assert.equal(kolekciaObsahujeDiel("Stiahni si Filmy Rychle a zbesile Kolekce (2001-2021)(CZ)[1080p] DDP5.1 10bit", 2), true);
    assert.equal(kolekciaObsahujeDiel("Stiahni si Filmy Rychle a zbesile 8 filmu (2001-2021)(CZ)[1080p]", 2), true);
    assert.equal(kolekciaObsahujeDiel("Stiahni si Filmy Rychle a zbesile Kolekce (2001-2021)(CZ)[1080p] AAC2.0", 3), true);
    assert.equal(kolekciaObsahujeDiel("Stiahni si Filmy Rychle a zbesile Kolekce (2001-2021)(CZ)[1080p] Atmos 7.1.4", 2), true);
});

test("movie matcher honors an explicit part number from metadata/collection", () => {
    const meta = {
        titleOriginal: "2 Fast 2 Furious",
        titleCz: "Rychle a zběsile 2",
        yearStart: 2003,
        partNumber: 2
    };
    const names = ["2 Fast 2 Furious", "Rychle a zběsile 2"];
    assert.equal(movieTorrentMatches("Stiahni si Filmy Rychle a zbesile 1-8 Kolekce (2001-2021)(CZ)", meta, names), true);
    assert.equal(movieTorrentMatches("Stiahni si Filmy Rychle a zbesile 1-8 (2001-2021)(CZ)", meta, names), true);
    assert.equal(movieTorrentMatches("Stiahni si Filmy Rychle a zbesile 1 (2001)(CZ)", meta, names), false);
    assert.equal(movieTorrentMatches("Stiahni si Filmy Rychle a zbesile 2 (2003)(CZ)", meta, names), true);
    assert.equal(movieTorrentMatches("Stiahni si Filmy Rychle a zbesile Kolekce 1 (2001)(CZ)", meta, names), false);
});

test("a collection-named torrent with a single mismatched file gives no stream", () => {
    const meta = {
        titleOriginal: "2 Fast 2 Furious",
        titleCz: "Rychle a zběsile 2",
        yearStart: 2003,
        partNumber: 2
    };
    const files = [{ index: 0, path: "Rychle a zbesile 1 (2001).mkv", length: 4e9 }];
    assert.equal(vyberFilmovySubor(files, meta, ["Rychle a zběsile 2"], "Rychle a zbesile Kolekce"), null);
});

test("collection candidates survive the movie filter only when explicitly verified", () => {
    const meta = {
        titleOriginal: "2 Fast 2 Furious",
        titleCz: "2 Fast 2 Furious",
        yearStart: 2003,
        partNumber: 2
    };
    const pack = { id: "pack1", name: "Stiahni si Filmy Rychle a zbesile 1-8 (2001-2021)(CZ)[1080p]" };
    assert.equal(vyfiltrujMovieTorrenty([pack], meta, ["2 Fast 2 Furious"]).length, 0);
    assert.equal(vyfiltrujMovieTorrenty([pack], meta, ["2 Fast 2 Furious"], null, new Set(["pack1"])).length, 1);
    // A standalone earlier film (e.g. found through the first film's ČSFD link)
    // must never pass as part 2, even when its Czech base name matches.
    const part2Meta = {
        titleOriginal: "2 Fast 2 Furious",
        titleCz: "Rychle a zběsile 2",
        yearStart: 2003,
        partNumber: 2
    };
    const first = { id: "first", name: "Stiahni si Filmy Rychle a zbesile 1 (2001)(CZ)[1080p]" };
    assert.equal(vyfiltrujMovieTorrenty([first], part2Meta, ["Rychle a zběsile 2"]).length, 0);
});

test("TMDB collection data is reduced to the part number and first part", () => {
    const collection = zostavKolekciuZDat({
        id: 9485,
        name: "Fast & Furious Collection",
        parts: [
            { id: 13804, title: "Fast & Furious", original_title: "The Fast and the Furious", release_date: "2001-06-22" },
            { id: 584, title: "2 Fast 2 Furious", original_title: "2 Fast 2 Furious", release_date: "2003-06-05" },
            { id: 9615, title: "The Fast and the Furious: Tokyo Drift", original_title: "The Fast and the Furious: Tokyo Drift", release_date: "2006-06-02" }
        ]
    }, 584);
    assert.equal(collection.partNumber, 2);
    assert.equal(collection.totalParts, 3);
    assert.deepEqual(collection.firstPart, {
        tmdbId: "13804",
        title: "Fast & Furious",
        originalTitle: "The Fast and the Furious",
        year: 2001
    });
});
