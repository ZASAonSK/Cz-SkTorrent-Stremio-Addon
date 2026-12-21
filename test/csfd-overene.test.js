const test = require("node:test");
const assert = require("node:assert/strict");

const { vyfiltrujMovieTorrenty } = require("../lib/movie-matcher");
const { nemaOznacenieSerie, torrentSediSEpizodou, torrentSedisSeriou } = require("../lib/episode-matcher");

// Real SKTorrent names (December 2026) returned by the search for the film's
// exact ČSFD link. Without a TMDB key the metadata comes only from Cinemeta,
// which has English titles ("Kolya", "Tiger Theory", "Asterix and Obelix vs. Caesar").
const t = (id, name) => ({ id, name: `Stiahni si Filmy CZ/SK dabing ${name}` });

test("REGRESSION: torrents found via the ČSFD link survive the movie filter (Kolja)", () => {
    const meta = { titleOriginal: "Kolya", titleCz: "Kolya", yearStart: 1997 };
    const torrenty = [
        t("a1", "Kolja (1996)(CZ)[2160p][AIUpscale][HEVC] = CSFD 86%"),
        t("a2", "Kolja (1996)(CZ)[1080p][Director's Cut] = CSFD 86%"),
        t("a3", "Kolja (1996)(CZ) = CSFD 86%")
    ];
    // Before: the name check dropped all of them (BASE_MISMATCH "kolya").
    assert.equal(vyfiltrujMovieTorrenty(torrenty, meta, ["Kolya"]).length, 0);
    assert.equal(vyfiltrujMovieTorrenty(torrenty, meta, ["Kolya"], new Set(["a1", "a2", "a3"])).length, 3);
});

test("ČSFD-verified collections are kept even with a year range (Asterix 1-4)", () => {
    const meta = { titleOriginal: "Asterix and Obelix vs. Caesar", titleCz: "Asterix and Obelix vs. Caesar", yearStart: 1999 };
    const pack = t("p1", "Asterix a Obelix 1-4. filmů / Asterix et Obelix 1-4. movie (1999-2012)(CZ)[1080p][HEVC] = CSFD 70%");
    assert.equal(vyfiltrujMovieTorrenty([pack], meta, []).length, 0);
    assert.equal(vyfiltrujMovieTorrenty([pack], meta, [], new Set(["p1"])).length, 1);
});

test("torrents NOT found via ČSFD are still checked by name, year and sequel", () => {
    const meta = { titleOriginal: "Die Hard", titleCz: "Die Hard", yearStart: 1988 };
    const sequel = t("s2", "Smrtonosná past 2 / Die Hard 2 (1990)(CZ/EN)[2160p][HDR/DV][HEVC] = CSFD 84%");
    const iny = t("x1", "Teorie tygra (2016)(CZ)[1080p][HEVC] = CSFD 74%");
    assert.equal(vyfiltrujMovieTorrenty([sequel, iny], meta, ["Die Hard"], new Set(["a1"])).length, 0);
});

test("series names without any season/episode marker are recognized", () => {
    for (const n of [
        "Seriál Dobrodružství v Dinotopii / Dinotopie / Dinotopia (2002)(EN/CZ/SK)[BdRip][1080p][HEVC] = CSFD 58%",
        "Seriál Dinotopie (2002)(CZ) = CSFD 55%",
        "Seriál Nemocnice na kraji mesta (1977)(CZ) = CSFD 73%",
        "Seriál Bratrstvo neohrožených - Band of Brothers (2001)(CZ-ENG)[1080p][HEVC] = CSFD 94%"
    ]) {
        assert.equal(nemaOznacenieSerie(n), true, n);
        // ...which the episode matcher alone rejects for any concrete episode.
        assert.equal(torrentSedisSeriou(n, 1) && torrentSediSEpizodou(n, 1, 1), false, n);
    }
});

test("series names WITH a season/episode marker keep the normal episode filter", () => {
    for (const n of [
        "Seriál Černobyl / Chernobyl S01E04 - The Happiness of All Mankind (2019)(CZ)[1080p][WebRip][HEVC] = CSFD 96%",
        "Seriál Přátelé / Friends 3. serie (1996)(CZ)[HEVC][1080p] = CSFD 89%",
        "Seriál Dark - 2. serie [WebRip][720p] = CSFD 84%",
        "Seriál Stranger Things S05E05-E07 (2025)(CZ/EN)[1080p][WEB-DL] = CSFD 90%",
        "Seriál Simpsonovi / The Simpsons 36. série (2024)(CZ)[1080p][TvRip] = CSFD 92%",
        "Seriál Hra o trůny / Game of Thrones 3. série (2013)(CZ/EN)[2160p][HDR10/DV][HEVC] = CSFD 91%",
        "Seriál Vikingové / Vikings 1-3.serie [1080p] = CSFD 86%",
        "Seriál Ulice 1x05 (CZ)",
        "Seriál Arabela Epizoda 3 (CZ)",
        "Seriál Kancl / The Office 2. sezona (CZ)",
        "Seriál Dinotopia Part 2 (2002)"
    ]) {
        assert.equal(nemaOznacenieSerie(n), false, n);
    }
});
