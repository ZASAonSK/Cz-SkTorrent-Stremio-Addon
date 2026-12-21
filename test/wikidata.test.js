const test = require("node:test");
const assert = require("node:assert/strict");

const { spracujWikidataOdpoved } = require("../lib/wikidata");

// Shapes of the wikidata.org API responses (wbgetclaims / wbgetentities),
// trimmed from the real answers for Kolya (tt0116790 -> Q1141186).
const claims = (...values) => ({
    claims: { P2529: values.map(value => ({ mainsnak: { snaktype: "value", property: "P2529", datavalue: { value, type: "string" } } })) }
});
const labels = (qid, l) => ({
    entities: { [qid]: { id: qid, labels: Object.fromEntries(Object.entries(l).map(([k, v]) => [k, { language: k, value: v }])) } }
});

test("Wikidata API answer gives the ČSFD id and the Czech/Slovak labels", () => {
    const r = spracujWikidataOdpoved("Q1141186", claims("8805"), labels("Q1141186", { cs: "Kolja", sk: "Kolja" }));
    assert.deepEqual(r, { qid: "Q1141186", csfdId: "8805", cs: "Kolja", sk: "Kolja" });
});

test("Wikidata item without a ČSFD id or labels", () => {
    const r = spracujWikidataOdpoved("Q108839994", { claims: {} }, labels("Q108839994", {}));
    assert.deepEqual(r, { qid: "Q108839994", csfdId: null, cs: null, sk: null });
});

test("a ČSFD id with a slug keeps only the numeric part", () => {
    const r = spracujWikidataOdpoved("Q1", claims("12007-asterix-a-obelix"), labels("Q1", { cs: "Asterix a Obelix" }));
    assert.equal(r.csfdId, "12007");
    assert.equal(r.sk, null);
});
