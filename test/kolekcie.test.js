const test = require("node:test");
const assert = require("node:assert/strict");

const { vyberFilmovySubor, movieFileMatches } = require("../lib/movie-matcher");

// Real file lists of SKTorrent collections (December 2026), sizes in GB.
// Metadata as the addon now builds it: Cinemeta title + Wikidata CZ/SK names.
const GB = 1e9;
const subory = (...zoznam) => zoznam
    .map(([path, gb], index) => ({ path, length: gb * GB, index }))
    .sort((a, b) => b.length - a.length);
const vyber = (zoznam, meta, nazvy, nazovTorrentu) => {
    const v = vyberFilmovySubor(zoznam, meta, nazvy, nazovTorrentu);
    return v ? v.path : null;
};

const MATRIX = { titleOriginal: "The Matrix", titleCz: "Matrix", yearStart: 1999 };
const MATRIX_NAZVY = ["The Matrix", "Matrix"];

test("REGRESSION: Matrix 1-3 plays Matrix, not the largest file (Revolutions)", () => {
    const t = "Matrix 1-3  filmů / The Matrix 1-3  movie (1999-2003)(CZ/EN)[1080p]";
    assert.equal(vyber(subory(
        ["Matrix Reloaded.2003.BDRip.CZ.EN.1080p.mkv", 4.3],
        ["Matrix Revolutions.2003.BDRip.CZ.EN.1080p.mkv", 4.5],
        ["Matrix.1999.BDRip.CZ.EN.1080p.mkv", 4.5]), MATRIX, MATRIX_NAZVY, t), "Matrix.1999.BDRip.CZ.EN.1080p.mkv");
    assert.equal(vyber(subory(
        ["Matrix 2 Reloaded (2003)HD cz.dab.mp4", 3.1],
        ["Matrix 3 Revolutions (2003)HD cz.dab.mp4", 2.8],
        ["Matrix 1 (1999)HD cz.dab.mp4", 2.7]), MATRIX, MATRIX_NAZVY, t), "Matrix 1 (1999)HD cz.dab.mp4");
    // No years: the file with nothing but release words after the title wins.
    assert.equal(vyber(subory(
        ["Matrix-Revolutions-.CZ.avi", 1.5],
        ["Matrix-2-Reloaded-(2003) CZ.avi", 1.5],
        ["Matrix CZ.avi", 0.7]), MATRIX, MATRIX_NAZVY, t), "Matrix CZ.avi");
    assert.equal(vyber(subory(
        ["Matrix,The-Revolutions - Matrix-Revoluce.avi", 2.3],
        ["Matrix Reloaded,The - Matrix Reloaded.avi", 2.0],
        ["Matrix,The - Matrix.avi", 1.4]), MATRIX, MATRIX_NAZVY, t), "Matrix,The - Matrix.avi");
});

test("REGRESSION: a later part number right after the title is another film (Kmotr 2, Doba ledová 3)", () => {
    const kmotr = { titleOriginal: "The Godfather", titleCz: "Kmotr", yearStart: 1972 };
    assert.equal(movieFileMatches("Kmotr 2.avi", kmotr, ["Kmotr"]), false);
    assert.equal(movieFileMatches("Kmotr II (1974).avi", kmotr, ["Kmotr"]), false);
    assert.equal(movieFileMatches("Kmotr 1.avi", kmotr, ["Kmotr"]), true);
    assert.equal(movieFileMatches("Kmotr.DD.5.1.CZ.avi", kmotr, ["Kmotr"]), true);
    assert.equal(vyber(subory(["Kmotr 3.avi", 2.0], ["Kmotr 2.avi", 1.9], ["Kmotr 1.avi", 1.6]), kmotr, ["Kmotr"], "Kmotr 1.-3 filmů / The Godfather 1.-3 movie (CZ)"), "Kmotr 1.avi");
    const doba = { titleOriginal: "Ice Age", titleCz: "Doba ledová", yearStart: 2002 };
    assert.equal(vyber(subory(
        ["Doba ledová 3 - Úsvit dinosaurů (2009).avi", 1.4],
        ["Doba ledová 2 - Obleva (2006).avi", 1.3],
        ["Doba ledová (2002).avi", 1.2],
        ["Doba ledová 4 - Země v pohybu (2012).avi", 1.1]), doba, ["Ice Age", "Doba ledová"], "Doba ledová 1 - 4 (2002-2012)(CZ)"), "Doba ledová (2002).avi");
});

test("REGRESSION: the extension is not a word after the title (bobule.avi)", () => {
    const bobule = { titleOriginal: "Grapes", titleCz: "Bobule", yearStart: 2008 };
    assert.equal(movieFileMatches("bobule.avi", bobule, ["Grapes", "Bobule"]), true);
    assert.equal(vyber(subory(["bobule.avi", 1.3], ["2Bobule.avi", 1.3]), bobule, ["Grapes", "Bobule"], "Bobule 1 , Bobule 2 / Grapes 1 , Grapes 2 (2008-2009)(CZ)"), "bobule.avi");
});

test("Czech names and 'Prodloužená verze' find the part in a collection (Pán prstenů, Asterix)", () => {
    const lotr = { titleOriginal: "The Lord of the Rings: The Fellowship of the Ring", titleCz: "Pán prstenů: Společenstvo Prstenu", yearStart: 2001 };
    const nazvy = ["The Lord of the Rings: The Fellowship of the Ring", "The Lord of the Rings", "Pán prstenů: Společenstvo Prstenu", "Pán prstenů"];
    assert.equal(vyber(subory(
        ["1.Pán prstenů - Společenstvo Prstenu Prodloužená verze.mkv", 12.7],
        ["2.Pán prstenů - Dvě veže Prodloužená verze.mkv", 15.4],
        ["3.Pán prstenů - Návrat krále Prodloužená verze.mkv", 17.3]), lotr, nazvy, "Pan Prstenu Trilogie / The Lord of the Rings Trilogy (2001-2003)"),
        "1.Pán prstenů - Společenstvo Prstenu Prodloužená verze.mkv");
    const asterix = { titleOriginal: "Asterix and Obelix vs. Caesar", titleCz: "Asterix a Obelix", yearStart: 1999 };
    assert.equal(vyber(subory(
        ["Asterix a Obelix a Olympijské hry (2008) 1080p.mkv", 5.4],
        ["Asterix a Obelix (1999) 1080p.mkv", 5.1],
        ["Asterix a Obelix Mise Kleopatra (2002) 1080p.mkv", 4.1],
        ["Asterix a Obelix ve sluzbach jejiho Velicenstva (2012) 1080p.mkv", 3.3]), asterix, ["Asterix and Obelix vs. Caesar", "Asterix a Obelix"], "Asterix a Obelix 1-4. filmů (1999-2012)(CZ)"),
        "Asterix a Obelix (1999) 1080p.mkv");
});

test("a collection whose part cannot be identified gives no stream instead of the wrong film", () => {
    const sw = { titleOriginal: "Star Wars: Episode IV - A New Hope", titleCz: "Star Wars: Epizoda IV – Nová naděje", yearStart: 1977 };
    assert.equal(vyber(subory(
        ["Star Wars Despecialized Edition - Episode VI.mkv", 3.0],
        ["Star Wars Despecialized Edition - Episode IV.mkv", 2.9],
        ["Star Wars Despecialized Edition - Episode V.mkv", 2.8]), sw, ["Star Wars"], "Star Wars: Harmy's Despecialized Edition IV - VI (1977-1981)(CZ/EN)[1080p]"),
        "Star Wars Despecialized Edition - Episode IV.mkv");
    // No title, episode, part number or year to go by.
    assert.equal(vyber(subory(["disc-a.mkv", 3.0], ["disc-b.mkv", 2.9], ["disc-c.mkv", 2.8]), sw, ["Star Wars"], "Star Wars Trilogy (1977-1983)"), null);
    // ...but the release year picks the part when the names do not match.
    const lotr = { titleOriginal: "The Lord of the Rings: The Fellowship of the Ring", titleCz: "Pán prstenů: Společenstvo Prstenu", yearStart: 2001 };
    assert.equal(vyber(subory(
        ["LOTR 1 - The Fellowship Of The Ring (2001).1080p.Cz.Eng 6ch.mkv", 4.3],
        ["LOTR 2 - The Two Towers (2002).1080p.Cz.Eng 6ch.mkv", 4.3],
        ["LOTR 3 - Return of the King (2003).1080p.Cz.Eng 6ch.mkv", 4.3]), lotr, [], "Pan prstenu / Lord of the Rings - Trilogie (CZ,EN)[1080p]"),
        "LOTR 1 - The Fellowship Of The Ring (2001).1080p.Cz.Eng 6ch.mkv");
});

test("explicit TMDB partNumber picks the numbered file from a pack and never part 1 by accident", () => {
    const twoTowers = {
        titleOriginal: "The Lord of the Rings: The Two Towers",
        titleCz: "Pán prstenů: Dvě věže",
        yearStart: 2002,
        partNumber: 2
    };
    const nazvy = ["The Lord of the Rings: The Two Towers", "The Lord of the Rings", "Pán prstenů: Dvě věže", "Pán prstenů"];
    const pack = "Pan Prstenu Trilogie Prodlouzena Verze / The Lord Of The Rings Trilogy Extended (2001-2003)(CZ/EN)[HEVC][2160p]";
    assert.equal(vyber(subory(
        ["Pán Prstenu 1 Společenstvo Prstenu.mkv", 31.0],
        ["Pán Prstenu 2 Dve Veze.mkv", 30.0],
        ["Pán Prstenu 3 Navrat Krale.mkv", 29.0]), twoTowers, nazvy, pack),
        "Pán Prstenu 2 Dve Veze.mkv");
    // Pack with only the first part must be rejected for part 2.
    assert.equal(vyber(subory(["Pán Prstenu 1 Společenstvo Prstenu.mkv", 31.0]), twoTowers, nazvy, pack), null);
});

test("ordinary movie torrents keep the old behaviour (largest file)", () => {
    const kolja = { titleOriginal: "Kolya", titleCz: "Kolja", yearStart: 1997 };
    // movie + sample/extras
    assert.equal(vyber(subory(["film.mkv", 4.0], ["sample.mkv", 0.1], ["Making of.mkv", 0.6]), kolja, ["Kolya"], "Kolja (1996)(CZ)[1080p]"), "film.mkv");
    // two CDs of one film, not a collection
    assert.equal(vyber(subory(["cd1.avi", 0.70], ["cd2.avi", 0.69]), kolja, ["Kolya"], "Kolja (1996)(CZ)[DVDRip]"), "cd1.avi");
    // single file
    assert.equal(vyber(subory(["xyz.mkv", 3.6]), kolja, ["Kolya"], "Kolja (1996)(CZ)"), "xyz.mkv");
    assert.equal(vyberFilmovySubor([], kolja, [], ""), null);
});
