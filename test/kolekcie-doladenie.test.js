const test = require("node:test");
const assert = require("node:assert/strict");

const { zistiDielAFranchise, kolekciaObsahujeDiel, kolekciaPatriSerii } = require("../lib/collection-matcher");
const { movieFileMatches, movieTorrentMatches, vyberFilmovySubor } = require("../lib/movie-matcher");
const { spracujSerie, seriaSediNaFilm } = require("../lib/wikidata");

const subory = (...cesty) => cesty.map((path, index) => ({ path, index, length: 4e9 - index }));
const vyber = (...a) => vyberFilmovySubor(...a)?.path ?? null;

test("REGRESSION: a known part number does not drop standalone releases without a number", () => {
    const matrix = { titleOriginal: "The Matrix Reloaded", titleCz: "Matrix Reloaded", yearStart: 2003, partNumber: 2 };
    assert.equal(movieTorrentMatches("Stiahni si Filmy Matrix Reloaded / The Matrix Reloaded (2003)(CZ)[1080p]", matrix), true);
    const lotr = { titleOriginal: "The Lord of the Rings: The Two Towers", titleCz: "Pán prstenů: Dvě věže", yearStart: 2002, partNumber: 2 };
    const nazvy = [lotr.titleOriginal, "The Lord of the Rings", lotr.titleCz, "Pán prstenů"];
    assert.equal(movieTorrentMatches("Stiahni si Filmy Pán prstenů: Dvě věže (2002)(CZ)[1080p]", lotr, nazvy), true);
    assert.equal(movieTorrentMatches("Stiahni si Filmy Pán prstenů 1 (CZ)[1080p]", lotr, nazvy), false);
    assert.equal(movieTorrentMatches("Stiahni si Filmy Pán prstenů 1-3 (2001-2003)(CZ)", lotr, nazvy), true);
});

test("a file named only after the series is not a later part", () => {
    const tokyo = { titleOriginal: "The Fast and the Furious: Tokyo Drift", titleCz: "Rychle a zběsile: Tokijská jízda", yearStart: 2006, partNumber: 3 };
    const nazvy = [tokyo.titleOriginal, "The Fast and the Furious", tokyo.titleCz, "Rychle a zběsile"];
    const pack = "Rychle a zběsile / The Fast and the Furious 1-11 filmů (2001-2023)(CZ)";
    assert.equal(vyber(subory("The Fast and the Furious.mp4", "2 Fast 2 Furious.mp4", "Fast Five.mp4"), tokyo, nazvy, pack), null);
    assert.equal(vyber(subory("The Fast and the Furious.mp4", "The Fast and the Furious Tokyo Drift.mp4"), tokyo, nazvy, pack),
        "The Fast and the Furious Tokyo Drift.mp4");
    assert.equal(vyber(subory("Rychle a zbesile 1.mkv", "Rychle a zbesile 2.mkv", "Rychle a zbesile 3.mkv"), tokyo, nazvy, pack),
        "Rychle a zbesile 3.mkv");
});

test("Roman ranges, part lists and quadrilogies are collections", () => {
    for (const n of ["Kmotr I-III (1972-1990)", "Kmotr I-III kolekce", "Kmotr I, II, III", "Shrek 1,2,3", "Shrek 1+2", "Vetřelec Kvadrilogie (1979-1997)"]) {
        assert.equal(kolekciaObsahujeDiel(n, 2), true, n);
    }
    assert.equal(kolekciaObsahujeDiel("Kmotr I-III (1972-1990)", 4), false);
    assert.equal(kolekciaObsahujeDiel("Shrek 1+2", 3), false);
    assert.equal(kolekciaObsahujeDiel("Rychle a zbesile 2 (2003)(CZ)[1080p] DD 5.1", 2), false);
});

test("a pack found by the series name must contain the whole name", () => {
    assert.equal(kolekciaPatriSerii("Stiahni si Filmy Texas Chainsaw Massacre Kolekce (1974-2006)", ["Saw"]), false);
    assert.equal(kolekciaPatriSerii("Stiahni si Filmy Saw 1-7 (2004-2010)(CZ)", ["Saw"]), true);
    assert.equal(kolekciaPatriSerii("Stiahni si HD Filmy Rychle a zbesile: Kolekce / The Fast and the Furious: Collection (2001-2021)", ["Rychle a zbesile"]), true);
    assert.equal(kolekciaPatriSerii("Stiahni si HD Filmy Shrek: The Collection (2001-2010)(CZ)[720p]", ["Shrek"]), true);
    assert.equal(kolekciaPatriSerii("Stiahni si Filmy Rychle a zběsile: 1.-8 (2001-2017)(CZ)", ["Rychle a zbesile"]), true);
});

test("episode number wins over the release order (Star Wars)", () => {
    const meta = { titleOriginal: "Star Wars: Episode I - The Phantom Menace", titleCz: "Star Wars: Epizoda I - Skrytá hrozba", yearStart: 1999 };
    const r = zistiDielAFranchise({ name: "Star Wars Collection", partNumber: 4 }, meta, []);
    assert.equal(r.diel, 1);
    assert.ok(r.zakladneNazvy.includes("Star Wars"));
    assert.equal(vyber(subory("Star Wars 4.mkv", "Star Wars 1.mkv", "Star Wars 2.mkv"), { ...meta, partNumber: r.diel },
        [meta.titleOriginal, "Star Wars"], "Star Wars 1-6"), "Star Wars 1.mkv");
    // "Part 2" is not an episode: Deathly Hallows 2 is the 8th film.
    assert.equal(zistiDielAFranchise({ partNumber: 8 }, { titleOriginal: "Harry Potter and the Deathly Hallows: Part 2" }, []).diel, 8);
});

test("Wikidata series ordinal is used as the part number", () => {
    const claim = (id, n) => ({ mainsnak: { datavalue: { value: { id } } }, qualifiers: n ? { P1545: [{ datavalue: { value: n } }] } : undefined });
    assert.deepEqual(spracujSerie({ claims: { P179: [claim("Q1"), claim("Q1576873", "3")] } }), [{ qid: "Q1576873", partNumber: 3 }]);
    assert.deepEqual(spracujSerie({ claims: {} }), []);
    assert.equal(seriaSediNaFilm(["DreamWorks Animation feature"], ["Shrek 2"]), false);
    assert.equal(seriaSediNaFilm(["Shrek"], ["Shrek 2"]), true);
    assert.equal(seriaSediNaFilm(["Rychle a zběsile", "Fast & Furious"], ["Fast Five", "Rychle a zběsile 5"]), true);
    assert.equal(seriaSediNaFilm(["Marvel Cinematic Universe"], ["Captain Marvel"]), false);
    assert.equal(seriaSediNaFilm(["It"], ["It Chapter Two"]), true);
    assert.equal(seriaSediNaFilm(["The Matrix series"], ["Matrix Reloaded"]), true);
    const r = zistiDielAFranchise({ partNumber: 3, name: "Fast & Furious", nazvy: ["Rychle a zběsile", "Rýchlo a zbesilo"] },
        { titleOriginal: "The Fast and the Furious: Tokyo Drift" }, []);
    assert.equal(r.zakladneNazvy[0], "Rychle a zbesile");
});

test("without a title match a pack file is chosen by the series name and part number", () => {
    const kmotr = { titleOriginal: "The Godfather Part II", titleCz: "Kmotr II", yearStart: 1974, partNumber: 2, nazvySerie: ["Kmotr", "The Godfather"] };
    const pack = "Kmotr 1.-3 filmů / The Godfather 1.-3 movie (1972-1990)(CZ)";
    assert.equal(vyber(subory("Kmotr 2.avi", "Kmotr 3.avi", "Kmotr 1.avi"), kmotr, ["The Godfather Part II", "Kmotr II"], pack), "Kmotr 2.avi");
    // A contradicting year or two candidates: no stream.
    assert.equal(vyber(subory("Kmotr 2 (1990).avi", "Kmotr 3.avi", "Kmotr 1.avi"), kmotr, ["Kmotr II"], pack), null);
    assert.equal(vyber(subory("Kmotr 2 verze A.avi", "Kmotr 2 verze B.avi", "Kmotr 1.avi"), kmotr, ["Kmotr II"], pack), null);
    // A trailer is not the film; the folder's range is not the part number.
    const strany = subory("Kmotr A.avi", "Kmotr B.avi", "Kmotr C.avi");
    assert.equal(vyber([...strany, { path: "Kmotr 2 trailer.avi", index: 9, length: 1e7 }], kmotr, ["Kmotr II"], pack), null);
    assert.equal(vyber([...subory("Kmotr 1.avi", "Kmotr 2.avi", "Kmotr 3.avi"), { path: "Kmotr 2 sample.avi", index: 9, length: 1e7 }], kmotr, ["Kmotr II"], pack), "Kmotr 2.avi");
    assert.equal(vyber(subory("Kmotr 1-3 (1972-1990)/Kmotr 1.avi", "Kmotr 1-3 (1972-1990)/Kmotr 2.avi", "Kmotr 1-3 (1972-1990)/Kmotr 3.avi"), kmotr, ["Kmotr II"], pack),
        "Kmotr 1-3 (1972-1990)/Kmotr 2.avi");
    const sw = { titleOriginal: "Star Wars: Episode I - The Phantom Menace", titleCz: "Star Wars: Epizoda I – Skrytá hrozba", yearStart: 1999, partNumber: 1, nazvySerie: ["Star Wars"] };
    assert.equal(vyber(subory("Hviezdne vojny - epizóda 5 - Impérium vracia úder.mkv", "Hviezdne vojny - epizóda 1 - Skrytá hrozba.mkv",
        "Hviezdne vojny - epizóda 6 - Návrat Jediho.mkv"), sw, [sw.titleOriginal, "Star Wars"], "Star Wars - kolekcia 6. filmů"),
        "Hviezdne vojny - epizóda 1 - Skrytá hrozba.mkv");
});

test("a torrent or file named only after the series is not a later part, unless the year says so", () => {
    const lotr = { titleOriginal: "The Lord of the Rings: The Two Towers", titleCz: "Pán prstenů: Dvě věže", yearStart: 2002, partNumber: 2 };
    const nazvy = [lotr.titleOriginal, "The Lord of the Rings", lotr.titleCz, "Pán prstenů"];
    assert.equal(movieTorrentMatches("Pán prstenů (2001)(CZ)", lotr, nazvy), false);
    assert.equal(movieTorrentMatches("Pán prstenů (CZ)[1080p]", lotr, nazvy), false);
    assert.equal(movieTorrentMatches("Pán prstenů (2002)(CZ)", lotr, nazvy), true);
    assert.equal(vyber(subory("Pan prstenu (2001).mkv", "Pan prstenu (2002).mkv", "Pan prstenu (2003).mkv"), lotr, nazvy, "Pan prstenu 1-3"), "Pan prstenu (2002).mkv");
});

test("Star Wars (1977): series name is the film's own title, 5.1 is not a part", () => {
    const sw = { titleOriginal: "Star Wars", titleCz: "Star Wars: Epizoda IV – Nová naděje", yearStart: 1977, partNumber: 4 };
    assert.equal(vyber(subory("Star Wars.avi", "Empire Strikes Back.avi", "Return of the Jedi.avi"), sw, ["Star Wars"], "Star Wars Trilogy (1977-1983)"), "Star Wars.avi");
    const cinemeta = { ...sw, titleOriginal: "Star Wars: Episode IV - A New Hope", jePrvyDiel: true };
    assert.equal(vyber(subory("Star Wars.avi", "Empire Strikes Back.avi", "Return of the Jedi.avi"), cinemeta, ["Star Wars"], "Star Wars Trilogy (1977-1983)"), "Star Wars.avi");
    assert.equal(movieTorrentMatches("Star Wars 5.1 CZ (1977)", sw, ["Star Wars"]), true);
});

test("part number 1 (Episode I) rejects other numbers", () => {
    const ep1 = { titleOriginal: "Star Wars: Episode I - The Phantom Menace", titleCz: "Star Wars: Epizoda I", yearStart: 1999, partNumber: 1 };
    assert.equal(movieTorrentMatches("Star Wars 4 (CZ)", ep1, ["Star Wars"]), false);
    assert.equal(movieTorrentMatches("Star Wars 1 (CZ)", ep1, ["Star Wars"]), true);
    assert.equal(movieFileMatches("Star Wars 1.mkv", ep1, ["Star Wars"]), true);
    assert.equal(movieFileMatches("Star Wars 4.mkv", ep1, ["Star Wars"]), false);
});

test("pack words after a colon, ranges to X, file sizes", () => {
    for (const n of ["Saw: Trilogy", "Saw: Saga", "Saw: Kvadrilogie", "Saw: Antologie (CZ)", "Saw Trilogie (2004-2006)"]) assert.equal(kolekciaPatriSerii(n, ["Saw"]), true, n);
    assert.equal(kolekciaPatriSerii("Saw: Spiral", ["Saw"]), false);
    assert.equal(kolekciaObsahujeDiel("Saw I-X (2004-2023)", 2), true);
    assert.equal(kolekciaObsahujeDiel("Shrek 3 (2007)(CZ) 1,2GB", 2), false);
    const shrek = { titleOriginal: "Shrek 2", titleCz: "Shrek 2", yearStart: 2004, partNumber: 2 };
    assert.equal(movieTorrentMatches("Shrek 1,2,3 (2001-2007)(CZ)", shrek, ["Shrek 2"]), true);
});

test("REGRESSION: series name with an article (real Matrix pack file names)", () => {
    const matrix = { titleOriginal: "The Matrix Reloaded", titleCz: "Matrix Reloaded", yearStart: 2003, partNumber: 2, nazvySerie: ["The Matrix"] };
    const nazvy = ["The Matrix Reloaded", "Matrix Reloaded"];
    const pack = "Matrix 1-3. filmů / The Matrix 1-3. movie (1999-2003)(CZ)[720p]";
    // Parts 2 and 3 are both from 2003, so only the number tells them apart.
    const a = [1, 2, 3].map(n => `Matrix ${n} (${n === 1 ? 1999 : 2003})(1080p)(Remastered)(CZ-EN-SK) PHDTeam.mkv`);
    assert.equal(vyber(subory(...a), matrix, nazvy, pack), a[1]);
    const b = ["Matrix 1 (1999)HD cz.dab.mp4", "Matrix 2 Reloaded (2003)HD cz.dab.mp4", "Matrix 3 Revolutions (2003)HD cz.dab.mp4"];
    assert.equal(vyber(subory(...b), matrix, nazvy, pack), b[1]);
});

const godfather = { titleOriginal: "The Godfather Part II", titleCz: "Kmotr II", yearStart: 1974, partNumber: 2, nazvySerie: ["Kmotr"] };
const ep1 = { titleOriginal: "Star Wars: Episode I - The Phantom Menace", titleCz: "Star Wars: Epizoda I - Skrytá hrozba", yearStart: 1999, partNumber: 1, nazvySerie: ["Star Wars"] };
const ep1Nazvy = [ep1.titleOriginal, "Star Wars", ep1.titleCz];

test("a two-film pack plays the requested part, not the largest file", () => {
    for (const pack of ["Kmotr I, II (CZ)", "Kmotr I-II (CZ)", "Kmotr 1+2 (CZ)", "Kmotr Antologie"]) {
        assert.equal(vyber(subory("Kmotr 1.avi", "Kmotr 2.avi"), godfather, ["Kmotr II"], pack), "Kmotr 2.avi", pack);
        assert.equal(vyber(subory("Prvni.avi", "Druhy.avi"), godfather, ["Kmotr II"], pack), null, pack);
    }
});

test("a number is not enough when the pack's years exclude the film", () => {
    const f = subory("Star Wars 1.avi", "Star Wars 2.avi", "Star Wars 3.avi");
    assert.equal(vyber(f, ep1, ep1Nazvy, "Star Wars Trilogie (1977-1983)"), null);
    assert.equal(vyber(f, ep1, ep1Nazvy, "Star Wars Trilogie (1999-2005)"), "Star Wars 1.avi");
    // Real pack: years sorted by episode, so 1983 is outside, but the name is exact.
    const ep6 = { titleOriginal: "Star Wars: Episode VI - Return of the Jedi", titleCz: "Star Wars: Epizoda VI - Návrat Jediů", yearStart: 1983, partNumber: 6, nazvySerie: ["Star Wars"] };
    const pack = "Hvězdné války / Star Wars - kolekce 11 filmů (1999-2019)(CZ/EN)[2160p][HEVC]";
    assert.equal(vyber(subory("1.Star Wars Episode I - The Phantom Menace 1999.mkv", "7.Star Wars Episode V - The Empire Strikes Back 1980.mkv", "8.Star Wars Episode VI - Return of the Jedi 1983.mkv"), ep6, [ep6.titleOriginal, "Star Wars", ep6.titleCz], pack),
        "8.Star Wars Episode VI - Return of the Jedi 1983.mkv");
    assert.equal(vyber(subory("Star Wars Episode V.mkv", "Star Wars Episode VI.mkv"), ep6, [ep6.titleOriginal, "Star Wars", ep6.titleCz], "Star Wars IV - VI (1977-1981)"), "Star Wars Episode VI.mkv");
});

test("folders: a range is not a part number, a single number is", () => {
    assert.equal(vyber(subory("Star Wars 1-6/Empire Strikes Back.avi", "Star Wars 1-6/Phantom.avi", "Star Wars 1-6/Jedi.avi"), ep1, ep1Nazvy, "Star Wars 1-6 (1977-2005)"), null);
    assert.equal(vyber(subory("Star Wars I-VI/Empire Strikes Back.avi", "Star Wars I-VI/Phantom.avi", "Star Wars I-VI/Jedi.avi"), ep1, ep1Nazvy, "Star Wars 1-6 (1977-2005)"), null);
    assert.equal(vyber(subory("Kmotr 1/film.avi", "Kmotr 2/film.avi", "Kmotr 3/film.avi"), godfather, ["Kmotr II"], "Kmotr 1-3"), "Kmotr 2/film.avi");
});

test("pack names found by the series name", () => {
    for (const n of ["Shrek filmová kolekce (CZ)", "Shrek kompletná kolekcia", "Shrek filmy 1-3", "Shrek všechny díly 1-4"]) assert.equal(kolekciaPatriSerii(n, ["Shrek"]), true, n);
    assert.equal(kolekciaPatriSerii("Scary Movie 1-5 (2000-2013)", ["Scary"]), true);
    assert.equal(kolekciaPatriSerii("Star Wars IV-VI (1977-1983)", ["Star Wars"]), true);
    assert.equal(kolekciaPatriSerii("Kmotr II-III", ["Kmotr"]), true);
    assert.equal(kolekciaPatriSerii("Filmy Texas Chainsaw Massacre Kolekce", ["Saw"]), false);
    assert.equal(kolekciaPatriSerii("Shrek a jeho svet filmy 1-3", ["Shrek jeho"]), false);
    // Only a list counted from 1 stands for all parts.
    assert.equal(kolekciaObsahujeDiel("Shrek 1+3", 2), false);
});

test("Star Wars (1977) without a TMDB key keeps the original trilogy", () => {
    const sw = { titleOriginal: "Star Wars: Episode IV - A New Hope", titleCz: null, yearStart: 1977, partNumber: 4, nazvySerie: ["Star Wars"] };
    const nazvy = [sw.titleOriginal, "Star Wars"];
    const f = subory("Star Wars.avi", "Empire Strikes Back.avi", "Return of the Jedi.avi");
    for (const pack of ["Star Wars Trilogy (1977-1983)", "Star Wars 1-3 (1977-1983)"]) {
        assert.equal(vyber(f, sw, nazvy, pack), "Star Wars.avi", pack);
    }
    assert.equal(movieTorrentMatches("Star Wars 1-3 (1977-1983)", sw, nazvy), true);
    assert.equal(vyber(f, ep1, ep1Nazvy, "Star Wars Trilogy"), null);
    assert.equal(movieTorrentMatches("Star Wars 1-3 (1999-2005)", sw, nazvy), false);
});

test("packs of a first film and packs named by a word known only to the collection parser", () => {
    assert.equal(movieTorrentMatches("Vetřelec (1979-1997)(CZ) 4 filmy", { titleOriginal: "Alien", titleCz: "Vetřelec", yearStart: 1979 }), true);
    assert.equal(movieTorrentMatches("Vetřelci (1979-1997)(CZ) Kvadrilogie", { titleOriginal: "Aliens", titleCz: "Vetřelci", yearStart: 1986, partNumber: 2 }), true);
});

test("bonus files are skipped by name and by size", () => {
    const f = subory("Kmotr A.avi", "Kmotr B.avi", "Kmotr C.avi");
    assert.equal(vyber([...f, { path: "Kmotr 2 bonus.avi", index: 9, length: 1.5e9 }], godfather, ["Kmotr II"], "Kmotr 1-3"), null);
    assert.equal(vyber([...f, { path: "Kmotr 2 rozhovor.avi", index: 9, length: 1e8 }], godfather, ["Kmotr II"], "Kmotr 1-3"), null);
});
