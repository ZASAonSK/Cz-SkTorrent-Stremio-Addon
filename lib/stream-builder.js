// Pôvodne: Judzim/Cz-SkTorrent-Stremio-Addon (AGPL-3.0), upravené pre zlúčený projekt
const { formatBytes, langToFlag, logInfo, logSuccess, logWarn, odstranDiakritiku, userCacheKey } = require("./common");
const { bezBonusov, vyberFilmovySubor } = require("./movie-matcher");
const { stiahnutTorrentData } = require("./sktorrent");
const { jeRDNazovBlokovany } = require("./realdebrid");

// ---------------------------------------------------------------------------
// JAZYKY (rovnaká sada ako badge v Nuvio) - vlajka, slová/skratky (nezáleží na
// veľkosti písmen) a krátke 2-písmenové kódy (rátajú sa len VEĽKÝMI písmenami,
// aby sa nechytali bežné slová ako "it", "no", "he"...)
// ---------------------------------------------------------------------------
const JAZYKY = {
    CZ: { flag: "🇨🇿", slova: ["czech", "cesky", "česky", "ces", "cze", "cz"], kody: ["CS"] },
    SK: { flag: "🇸🇰", slova: ["slovak", "slovensky", "slk", "slo", "sk"], kody: [] },
    EN: { flag: "🇬🇧", slova: ["english", "eng", "en"], kody: [] },
    PL: { flag: "🇵🇱", slova: ["polish", "polski", "pol"], kody: ["PL"] },
    ES: { flag: "🇪🇸", slova: ["spanish", "spa", "esp"], kody: ["ES"] },
    FR: { flag: "🇫🇷", slova: ["french", "fre", "fra"], kody: ["FR"] },
    DE: { flag: "🇩🇪", slova: ["german", "ger", "deu"], kody: ["DE"] },
    IT: { flag: "🇮🇹", slova: ["italian", "ita"], kody: [] },
    PT: { flag: "🇵🇹", slova: ["portuguese", "por"], kody: ["PT"] },
    BR: { flag: "🇧🇷", slova: ["brazilian", "ptbr", "pt-br"], kody: [] },
    RU: { flag: "🇷🇺", slova: ["russian", "rus"], kody: ["RU"] },
    JP: { flag: "🇯🇵", slova: ["japanese", "jpn", "jap"], kody: ["JA", "JP"] },
    KR: { flag: "🇰🇷", slova: ["korean", "kor"], kody: ["KO"] },
    CN: { flag: "🇨🇳", slova: ["chinese", "chi", "zho"], kody: ["ZH", "CN"] },
    IN: { flag: "🇮🇳", slova: ["hindi", "hin"], kody: [] },
    SA: { flag: "🇸🇦", slova: ["arabic", "ara"], kody: [] },
    TR: { flag: "🇹🇷", slova: ["turkish", "tur"], kody: ["TR"] },
    NL: { flag: "🇳🇱", slova: ["dutch", "nld", "dut"], kody: ["NL"] },
    SE: { flag: "🇸🇪", slova: ["swedish", "swe"], kody: ["SV"] },
    NO: { flag: "🇳🇴", slova: ["norwegian", "nob"], kody: [] },
    DK: { flag: "🇩🇰", slova: ["danish", "dan"], kody: ["DA", "DK"] },
    FI: { flag: "🇫🇮", slova: ["finnish", "fin"], kody: ["FI"] },
    HU: { flag: "🇭🇺", slova: ["hungarian", "hun"], kody: ["HU"] },
    RO: { flag: "🇷🇴", slova: ["romanian", "ron", "rum"], kody: ["RO"] },
    UA: { flag: "🇺🇦", slova: ["ukrainian", "ukr"], kody: ["UA"] },
    GR: { flag: "🇬🇷", slova: ["greek", "ell", "gre"], kody: ["EL"] },
    IL: { flag: "🇮🇱", slova: ["hebrew", "heb"], kody: [] },
    TH: { flag: "🇹🇭", slova: ["thai", "tha"], kody: ["TH"] },
    VN: { flag: "🇻🇳", slova: ["vietnamese", "vie"], kody: ["VI"] },
    ID: { flag: "🇮🇩", slova: ["indonesian"], kody: [] },
    MY: { flag: "🇲🇾", slova: ["malay", "msa"], kody: [] },
    HR: { flag: "🇭🇷", slova: ["croatian", "hrv"], kody: ["HR"] },
    RS: { flag: "🇷🇸", slova: ["serbian", "srp"], kody: ["SR"] },
    BG: { flag: "🇧🇬", slova: ["bulgarian", "bul"], kody: ["BG"] },
    SI: { flag: "🇸🇮", slova: ["slovenian", "slovene", "slv"], kody: ["SL"] }
};

const HRANICA_PRED = "(?<![\\p{L}\\p{N}])";
const HRANICA_ZA = "(?![\\p{L}\\p{N}])";
function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

// Predkompilované regexy pre každý jazyk
const JAZYK_REGEXY = Object.entries(JAZYKY).map(([kod, d]) => ({
    kod,
    flag: d.flag,
    reSlova: d.slova.length
        ? new RegExp(`${HRANICA_PRED}(?:${d.slova.map(escRe).join("|")})${HRANICA_ZA}`, "iu")
        : null,
    reKody: d.kody.length
        ? new RegExp(`${HRANICA_PRED}(?:${d.kody.map(escRe).join("|")})${HRANICA_ZA}`, "u")
        : null
}));

// Vráti kódy jazykov (CZ, SK, EN, ...) v poradí, v akom sa objavili v texte
function detekujJazyky(text) {
    const nalezene = [];
    for (const j of JAZYK_REGEXY) {
        let pozicia = -1;
        const idxFlag = text.indexOf(j.flag);
        if (idxFlag !== -1) pozicia = idxFlag;
        for (const re of [j.reSlova, j.reKody]) {
            if (!re) continue;
            const m = re.exec(text);
            if (m && (pozicia === -1 || m.index < pozicia)) pozicia = m.index;
        }
        if (pozicia !== -1) nalezene.push({ kod: j.kod, flag: j.flag, pozicia });
    }
    nalezene.sort((a, b) => a.pozicia - b.pozicia);
    return nalezene;
}

// Vyberie zo zoznamu video súborov ten, ktorý patrí k danej sérii/epizóde.
// Sezóna-špecifické vzorky (S06E03, 6x03, …) majú prioritu. Pri sezóna-agnóznych
// vzorkách (len "03. X.mkv"), ak sa nachádzajú viacero kandidátov v rôznych
// zložkách (napr. "Sezona 2/03. Sopka.mkv" vs "Sezona 6/03. Stávka postižených.mkv"),
// preferuje sa súbor v zložke danej sezóny, aby sa nevybral súbor z inej sezóny.
function vyberSuborPreEpizodu(videoSubory, seria, epizoda, jeMiniseria = false) {
    const epCislo = parseInt(epizoda, 10);
    const epStr = String(epCislo).padStart(2, "0");
    const seriaStr = String(seria).padStart(2, "0");

    const seriaVzorky = [
        new RegExp(`\\bS${seriaStr}[._-]?E${epStr}\\b`, "i"),
        new RegExp(`\\b${seria}x${epStr}\\b`, "i"),
        new RegExp(`\\b${seriaStr}x${epStr}\\b`, "i"),
        new RegExp(`\\b${seria}x0*${epCislo}\\b`, "i"),
        new RegExp(`S${seriaStr}[._-]?E${epStr}(?![0-9])`, "i")
    ];

    const bezSerieVzorky = [
        new RegExp(`[\\\\/](?:\\d+\\.\\s*s[eé]ri[ae][\\\\/])?0*${epCislo}[\\s._-][^\\\\/]*\\.(?:mp4|mkv|avi|m4v)$`, "i"),
        new RegExp(`Ep(?:isode)?[._\\s]*0*${epCislo}\\b`, "i"),
        new RegExp(`\\b0*${epCislo}[._\\s-]*(?:Epiz[oó]da|Diel|Časť|Cast)\\b`, "i"),
        new RegExp(`\\bE${epStr}\\b`, "i"),
        new RegExp(`(?:^|[\\\\/])[\\s._-]*0*${epCislo}[\\s._-].*\\.(?:mp4|mkv|avi|m4v)$`, "i")
    ];

    // Extrahuje číslo sezóny z názvu priečinka:
    //   "NN. série/" alebo "NN. Season/"  (číslo najprv, napr. "06. série/")
    //   "Sezona NN/" alebo "Sezóna NN/"    (text najprv, napr. "Sezona 6/")
    const sezonaVCeste = (p) => {
        let m = p.match(/(?:^|[\\/])(\d{1,2})\.\s*(?:s[eé]ri[ae]|season)(?:[\\/]|$)/i);
        if (m) return parseInt(m[1], 10);
        m = p.match(/(?:^|[\\/])(?:s[eé]ri[ae]|sez[oó]na|season)\s*(\d{1,2})(?:[\\/]|$)/i);
        if (m) return parseInt(m[1], 10);
        return null;
    };

    for (const vzorky of [seriaVzorky, bezSerieVzorky]) {
        for (const reg of vzorky) {
            const zhody = videoSubory.filter(f => reg.test(f.path));
            if (zhody.length === 0) continue;
            let vybrany = zhody[0];
            if (zhody.length > 1) {
                const sezonna = zhody.find(f => {
                    const s = sezonaVCeste(f.path);
                    return s !== null && s === seria;
                });
                if (sezonna) vybrany = sezonna;
            }
            return { index: vybrany.index, path: vybrany.path };
        }
    }

    // Pri 2. a ďalšej sérii (a bežných špeciáloch) by súbor bez série bol hádanie.
    if (Number(seria) !== 1 && !jeMiniseria) return null;
    const podlaCisla = suborPodlaCislaCasti(videoSubory, epCislo);
    return podlaCisla ? { index: podlaCisla.index, path: podlaCisla.path } : null;
}

// Minisérie bez SxxExx: "Dinotopia E1 (2002).mkv", "Dinotopie - 1. díl.avi",
// "1. část", "Part 1", "CD1", "DVD1", "Dinotopie 1.avi", "01.avi". Vzory sú
// voľnejšie, preto platia len ak žiadny súbor nemá označenie série a číslo
// sedí práve na jeden súbor.
function suborPodlaCislaCasti(videoSubory, epCislo) {
    const nazvy = bezBonusov(videoSubory).map(f => ({ f, n: menoPreCislo(f.path) }));
    if (videoSubory.some(f => /\bs\d{1,2}[._ -]?e\d|\b\d{1,2}x\d{1,3}\b|(?<!mini[-\s]?)\b(?:seri[ae]|sezon[ay]?|seasons?)\b/i.test(odstranDiakritiku(f.path)))) return null;

    for (const vzor of VZORY_CASTI) {
        const cisla = nazvy.map(x => x.n.match(vzor));
        // Takto musia byť očíslované všetky súbory, inak ide o náhodné číslo
        // v názve jednej epizódy ("Show 05 - Finale part 1.avi").
        if (!cisla.every(Boolean)) continue;
        const zhody = nazvy.filter((x, i) => Number(cisla[i][1]) === epCislo);
        return zhody.length === 1 ? zhody[0].f : null;
    }
    return null;
}

const VZORY_CASTI = [
    /\be(\d{1,3})(?!\d)/,
    /(?<!\d)(\d{1,3})[._\s-]*(?:dil|diel|cast|epizoda)\b/,
    /\b(?:dil|diel|cast|epizoda|part|pt|cd|dvd|disc|disk)[._\s-]*(\d{1,3})(?!\d)/,
    /(?:^|[\s._-])(\d{1,3})$/
];

function menoPreCislo(cesta) {
    return odstranDiakritiku(cesta.split(/[\\/]/).pop()).replace(/\.[a-z0-9]{2,4}$/i, "").toLowerCase()
        // Zvukové kanály ("DD5.1") nie sú číslo dielu.
        .replace(/(?:ddp?|e?ac-?3|aac|dts|atmos)?[\s._-]*(?<!\d)[1-9][._][01](?!\d)/g, " ");
}

// Vráti true, ak ide o film/špeciál a nie o konkrétnu epizódu seriálu.
// Rozhoduje sa podľa roku v názve torrentu/súboru a chýbajúceho kontextu série.
function jeFilmovySpecial(nazovSuboru, nazovTorrentu, seria, epizoda) {
    // Súbor, ktorý sám obsahuje SxxExx, je jednoznačne epizóda.
    if (new RegExp(`\\bS0?${seria}[._-]?E0*${epizoda}\\b|\\b0?${seria}x0*${epizoda}\\b`, "i").test(nazovSuboru)) {
        return false;
    }
    const torrentMaKontext = new RegExp(
        `\\bS0?${seria}[._-]?E0*${epizoda}\\b|` +
        `\\b0?${seria}x0*${epizoda}\\b|` +
        `\\b0*${seria}\\.?\\s*s[eé]ri[ae]\\b|` +
        `\\bs[eé]ri[ae]\\s*0*${seria}\\b|` +
        `\\bS0?${seria}\\b|` +
        `\\bSeason\\s*0*${seria}\\b`,
        "i"
    ).test(nazovTorrentu);
    if (torrentMaKontext) return false;
    return /\b(?:19|20)\d{2}\b/.test(nazovSuboru) || /\b(?:19|20)\d{2}\b/.test(nazovTorrentu);
}

// `nazvy`: all known titles (incl. CZ/SK) used to find the film inside a collection.
async function vytvoritStream(t, seria, epizoda, userAxios, meta, userConfig, nazvy = []) {
    logInfo(`Creating stream for torrent ID: ${t.id} (${t.name})`);

    const debridProv = userConfig?.debridProvider || (userConfig?.torbox ? "torbox" : "");
    const maDebrid = (debridProv === "torbox" && !!userConfig?.torbox) || (debridProv === "realdebrid" && !!userConfig?.realdebrid);

    const maLogin = !!((userConfig?.uid || userConfig?.user_id) && (userConfig?.pass || userConfig?.password));
    let torrentData = null;
    if (!maDebrid || maLogin) {
        torrentData = await stiahnutTorrentData(t.downloadUrl, userAxios, userCacheKey(userConfig));
        if (!torrentData && !maDebrid) return null;
    }

    let najdenyIndex = -1;
    let najdenyNazovSuboru = null;

    // --- OČISTENIE NÁZVU ---
    let cistyNazov = t.name.replace(/^Stiahni si\s*/i, "").trim();
    if (cistyNazov.toLowerCase().startsWith(t.category.trim().toLowerCase())) {
        cistyNazov = cistyNazov.slice(t.category.length).trim();
    }

    // --- VYHĽADANIE KONKRÉTNEJ EPIZÓDY ---
    if (torrentData && seria !== undefined && epizoda !== undefined) {
        const videoSubory = torrentData.files
            .filter(f => /\.(mp4|mkv|avi|m4v)$/i.test(f.path))
            .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }));

        if (videoSubory.length === 0) return null;

        const epCislo = parseInt(epizoda);
        const seriaStr = String(seria).padStart(2, "0");

        if (videoSubory.length === 1) {
            const nazovSuboru = videoSubory[0].path;
            const najdeneESubor =
                nazovSuboru.match(new RegExp(`S${seriaStr}[._-]?E(\\d{1,3})\\b`, "i")) ||
                nazovSuboru.match(new RegExp(`\\b${seria}x(\\d{1,3})\\b`, "i")) ||
                nazovSuboru.match(new RegExp(`Ep(?:isode)?[._\\s]*(\\d{1,3})\\b`, "i")) ||
                nazovSuboru.match(new RegExp(`\\b(\\d{1,3})[._\\s]*(?:Epiz[oó]da|Diel|Časť|Cast)\\b`, "i")) ||
                nazovSuboru.match(new RegExp(`\\bE(\\d{1,3})\\b`, "i"));

            if (najdeneESubor && parseInt(najdeneESubor[1]) !== epCislo) return null;
            // "Dinotopie 1.avi" nie je druhý diel minisérie.
            if (meta?.jeMiniseria) {
                const cislo = VZORY_CASTI.map(v => menoPreCislo(nazovSuboru).match(v)).find(Boolean);
                if (cislo && Number(cislo[1]) !== epCislo) return null;
            }

            // Filmové špeciály (napr. "South Park: The Streaming Wars, Part 2 (2022)")
            // nemajú v názve SxxExx, ale majú rok. Pre konkrétnu epizódu ich odmietneme,
            // ak ani názov torrentu neobsahuje kontext série/epizódy.
            if (jeFilmovySpecial(nazovSuboru, t.name, seria, epCislo)) {
                logWarn(`[TORRENT: ${t.name}] VYRADENÝ! Súbor "${nazovSuboru}" vyzerá ako film/špeciál, nie S${seria}E${epizoda}.`);
                return null;
            }

            najdenyIndex = videoSubory[0].index;
            najdenyNazovSuboru = videoSubory[0].path;
        } else {
            const vyber = vyberSuborPreEpizodu(videoSubory, seria, epizoda, meta?.jeMiniseria === true);
            if (vyber) {
                najdenyIndex = vyber.index;
                najdenyNazovSuboru = vyber.path;
                logSuccess(`[TORRENT: ${t.name}] ÚSPECH! Pre S${seria}E${epizoda} vybraný súbor: ${najdenyNazovSuboru}`);
            } else {
                logWarn(`[TORRENT: ${t.name}] VYRADENÝ! Vo vnútri ${videoSubory.length} súborov nebol nájdený žiadny zodpovedajúci S${seria}E${epizoda}.`);
                return null;
            }
        }
    } else if (torrentData) {
        // --- VYHĽADANIE SÚBORU PRE FILMY ---
        const videoSubory = torrentData.files
            .filter(f => /\.(mp4|mkv|avi|m4v)$/i.test(f.path))
            .sort((a, b) => (b.length || 0) - (a.length || 0));

        if (videoSubory.length > 0) {
            const filmovySubor = vyberFilmovySubor(videoSubory, meta, nazvy, t.name);
            if (!filmovySubor) {
                logWarn(`[TORRENT: ${t.name}] VYRADENÝ! Kolekcia s ${videoSubory.length} videami, žiadne nesedí na titul ani rok.`);
                return null;
            }
            najdenyIndex = filmovySubor.index;
            najdenyNazovSuboru = filmovySubor.path;
        } else if (torrentData.files.length > 0) {
            const najvacsiSubor = [...torrentData.files].sort((a, b) => (b.length || 0) - (a.length || 0))[0];
            najdenyIndex = najvacsiSubor.index;
            najdenyNazovSuboru = najvacsiSubor.path;
        }
    }

    // --- FORMÁTOVANIE METADÁT PRE TITLE ---
    const titleOriginalText = meta?.titleOriginal ? `${meta.titleOriginal}` : "";
    const titleCzText = meta?.titleCz ? `${meta.titleCz}` : "";
    const titleLine = titleCzText !== "" && titleOriginalText !== "" ? `${titleCzText} / ${titleOriginalText}` : (titleCzText !== "" ? titleCzText : titleOriginalText);

    let rokText = "📅 N/A";
    if (meta?.yearStart) {
        if (seria !== undefined) {
            rokText = meta.yearEnd && meta.yearStart !== meta.yearEnd ? `📅 ${meta.yearStart}-${meta.yearEnd}` : `📅 ${meta.yearStart}`;
        } else {
            rokText = `📅 ${meta.yearStart}`;
        }
    }

    const seriaEpizodaText = (seria !== undefined && epizoda !== undefined) ? `📺 Séria ${seria} • Epizóda ${epizoda}` : "";

    const analyzaNazvu = cistyNazov.toLowerCase();
    const kvality = [];
    if (analyzaNazvu.includes("2160p") || analyzaNazvu.includes("4k") || analyzaNazvu.includes("uhd")) kvality.push("4K");
    else if (analyzaNazvu.includes("1080p") || analyzaNazvu.includes("fhd")) kvality.push("1080p");
    else if (analyzaNazvu.includes("720p") || analyzaNazvu.includes("hd")) kvality.push("720p");
    else if (analyzaNazvu.includes("480p")) kvality.push("480p");

    if (analyzaNazvu.includes("hdr")) kvality.push("HDR");
    if (analyzaNazvu.includes("dovi") || analyzaNazvu.includes("vision")) kvality.push("Dolby Vision");
    if (analyzaNazvu.includes("hevc") || analyzaNazvu.includes("h265") || analyzaNazvu.includes("h.265") || analyzaNazvu.includes("x265")) kvality.push("HEVC");
    else if (analyzaNazvu.includes("x264") || analyzaNazvu.includes("h264") || analyzaNazvu.includes("h.264") || analyzaNazvu.includes("avc")) kvality.push("H.264");
    if (analyzaNazvu.includes("atmos")) kvality.push("Atmos");

    const sourceTypes = [];
    if (/\bweb[\s.-]?dl\b/i.test(cistyNazov)) sourceTypes.push('webdl');
    else if (/\bbluray\b|\bbdrip\b|\bbdremux\b/i.test(cistyNazov)) sourceTypes.push('bluray');
    if (/\bhdtv\b/i.test(cistyNazov)) sourceTypes.push('hdtv');
    if (/\bdvdrip\b/i.test(cistyNazov)) sourceTypes.push('dvdrip');
    if (/\bweb[\s.-]?rip\b/i.test(cistyNazov)) sourceTypes.push('webrip');
    if (/\bhdrip\b/i.test(cistyNazov)) sourceTypes.push('hdrip');
    if (/\bppv\b/i.test(cistyNazov)) sourceTypes.push('ppv');
    if (/\b(?:remux|remastered)\b/i.test(cistyNazov)) sourceTypes.push('remux');
    if (/\b(?:cam|tsrip|tele(?:sync|cine)|kino(?:rip)?)\b/i.test(cistyNazov)) sourceTypes.push('cam');
    if (/\b(?:scr(?:eener)?|dvdscr|bdscr|dvdscreener)\b/i.test(cistyNazov)) sourceTypes.push('screener');
    if (/\bvodrip\b|\bvod[-.\s]?rip\b/i.test(cistyNazov)) sourceTypes.push('vodrip');
    if (/\b(?:tvrip|satrip|dvbrip)\b/i.test(cistyNazov)) sourceTypes.push('tvrip');
    const sourceTag = sourceTypes.length > 0 ? sourceTypes.join(',') : 'neznámy';
    const kvalitaText = kvality.length > 0 ? `🎥 ${kvality.join(" • ")}` : "🎥 Kvalita neznáma";

    const hdrFeatures = [];
    if (analyzaNazvu.includes('hdr10')) hdrFeatures.push('hdr10');
    else if (analyzaNazvu.includes('hdr')) hdrFeatures.push('hdr');
    if (analyzaNazvu.includes('dovi') || analyzaNazvu.includes('vision')) hdrFeatures.push('dv');
    if (analyzaNazvu.includes('hevc') || analyzaNazvu.includes('h265') || analyzaNazvu.includes('x265')) hdrFeatures.push('hevc');
    if (analyzaNazvu.includes('atmos')) hdrFeatures.push('atmos');
    const hdrTag = hdrFeatures.length > 0 ? hdrFeatures.join(',') : '';

    const fileSize = torrentData && najdenyIndex !== -1 ?
        (torrentData.files.find(f => f.index === najdenyIndex)?.length || 0) :
        (torrentData ? torrentData.files.reduce((acc, f) => acc + (f.length || 0), 0) : 1048576);
    const formatFileSize = formatBytes(fileSize);
    const velkostText = `💿 ${formatFileSize} (🧩 ${t.size})`;

    // --- JAZYKY: rozpoznáva všetky jazyky z JAZYKY (slová, skratky aj vlajky) ---
    const najdeneJazyky = detekujJazyky(cistyNazov);
    const unikatneKody = najdeneJazyky.map(j => j.kod);
    const unikatneVlajky = najdeneJazyky.map(j => langToFlag[j.kod] || j.flag);
    let jazykText = "Neznámy jazyk";
    const jeSKCZ = unikatneKody.includes("CZ") || unikatneKody.includes("SK");
    if (unikatneVlajky.length > 0) {
        jazykText = unikatneVlajky.join(" / ");
    }
    // Textové kódy navyše, aby ich videli regexy pre badge (CZ SK EN ...)
    const jazykKodyText = unikatneKody.join(" ");

    const seedersText = t.seeds !== undefined ? `👥 Seeders: ${t.seeds}` : "👥 N/A";

    const riadkyTitle = [];
    const showConfig = userConfig && userConfig.show;
    const shouldShow = function(field) {
        if (!showConfig || !Array.isArray(showConfig) || showConfig.length === 0) return true;
        return showConfig.indexOf(field) >= 0;
    };

    if (titleLine) {
        let rokCisty = rokText.replace("📅 ", "");
        riadkyTitle.push(`${titleLine} ${rokCisty !== "N/A" ? `(${rokCisty})` : ""}`);
    }

    if (seriaEpizodaText) {
        riadkyTitle.push(seriaEpizodaText);
    }

    if (shouldShow('lang') || shouldShow('quality')) {
        var langPart = shouldShow('lang') ? jazykText : '';
        var qualPart = shouldShow('quality') ? kvalitaText : '';
        var sep = langPart && qualPart ? '   |   ' : '';
        riadkyTitle.push(`🔊 ${langPart}${sep}${qualPart}`);
    }

    if (shouldShow('size') || shouldShow('seeds')) {
        var sizePart = shouldShow('size') ? velkostText : '';
        var seedPart = shouldShow('seeds') ? seedersText : '';
        var sep2 = sizePart && seedPart ? '   |   ' : '';
        riadkyTitle.push(`${sizePart}${sep2}${seedPart}`);
    }

    if (najdenyNazovSuboru) {
        const ibaNazovSuboru = najdenyNazovSuboru.split('/').pop().split('\\').pop();
        riadkyTitle.push(`📄 Súbor: ${ibaNazovSuboru}`);
    }

    riadkyTitle.push(`🗂️ Torrent: ${cistyNazov}`);

    const bezpecnaVelkost = (fileSize && fileSize > 0) ? fileSize : 1048576;

    const povodnySubor = najdenyNazovSuboru || "video.mkv";
    let cistyNazovSuboru = povodnySubor.split('/').pop().split('\\').pop();

    const kontrolaNazvov = [cistyNazov, najdenyNazovSuboru || ''].filter(Boolean).join(' ');
    const jeRdBlokovany = jeRDNazovBlokovany(kontrolaNazvov);

    // --- BINGE GROUP LOGIKA PRE NUVIO / STREMIO ---
    const hlavneRozlisenie = kvality.find(k => /^(4K|2160p|1080p|720p|480p)$/i.test(k)) || (kvality.length > 0 ? kvality[0] : '1080p');
    const dubLangCode = jeSKCZ ? (unikatneKody.find(k => k === "CZ" || k === "SK") || 'czsk').toLowerCase() : 'orig';
    const dynamickyBingeGroup = `skt-series-${hlavneRozlisenie.toLowerCase()}-${dubLangCode}`;

    const popis = riadkyTitle.join("\n");

    // filename pre badge regexy: názov súboru + názov torrentu + jazykové kódy
    const filenameProBadge = [cistyNazovSuboru, cistyNazov, jazykKodyText].filter(Boolean).join(" ");

    // --- FINÁLNE TVORENIE OBJEKTU ---
    let streamObj = {
        name: `SKT\n${t.category.toUpperCase()}`,
        title: popis,
        description: popis,
        behaviorHints: {
            bingeGroup: dynamickyBingeGroup,
            filename: filenameProBadge,
            videoSize: bezpecnaVelkost
        },
        sktId: t.id,
        fileName: cistyNazovSuboru,
        infoHash: torrentData ? torrentData.infoHash : t.id,
        isPrivate: !!torrentData?.isPrivate,
        sources: torrentData
        
  ? [
      ...(torrentData.trackers || []).map(t => (/^(tracker|dht):/i.test(t) ? t : `tracker:${t}`)),
      `dht:${torrentData.infoHash}`
    ]
  : [],
        fileIdx: najdenyIndex === -1 ? 0 : najdenyIndex,
        isDub: jeSKCZ,
        seeds: t.seeds,
        languages: unikatneKody,
        _sortHdr: hdrTag,
        _sortSource: sourceTag,
        _sortRdBlocked: jeRdBlokovany ? 1 : 0,
        _sortName: cistyNazov,
        _sortCategory: t.category || "",
        _sortZaner: Array.isArray(t.zanre) ? t.zanre.join(",") : "",
        dubLang: dubLangCode
    };
    logInfo(`SOURCES ${t.id}: ${JSON.stringify(streamObj.sources)}`);
    return streamObj;
}

module.exports = { vytvoritStream, detekujJazyky, vyberSuborPreEpizodu, jeFilmovySpecial };
