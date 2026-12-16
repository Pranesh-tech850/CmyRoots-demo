// Understands "Hey cMyRoots" however the speech engine writes it down:
// "hey see my routes", "hi c my roots", "okay sea my root", "hey semi roots",
// "hey CMY roots" ... and also cleans up voice transcripts.
//
// Keep this file in sync with frontend/src/components/AI/wakePhrase.js

const HEY_WORDS = new Set([
    "hey", "hay", "hei", "heh", "he", "hi", "hai", "hii", "a", "ay", "eh",
    "ok", "okay", "k", "hello", "helo", "hallo", "yo"
]);

function sound(text) {
    return String(text || "")
        .toLowerCase()
        .replace(/[^a-z]/g, "")
        .replace(/^c(?=[^aeiouh])/, "si")
        .replace(/ph/g, "f")
        .replace(/ck/g, "k")
        .replace(/c(?=[eiy])/g, "s")
        .replace(/c/g, "k")
        .replace(/sh/g, "s")
        .replace(/(ee|ea|ie|ey|y)/g, "i")
        .replace(/(oo|ou|ue|ew|ow)/g, "u")
        .replace(/oa/g, "o")
        .replace(/e(s?)$/, "$1")
        .replace(/(.)\1+/g, "$1");
}

const TARGET = sound("see my roots"); // "simiruts"

function editDistance(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 0; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        }
    }
    return d[a.length][b.length];
}

function words(text) {
    const source = String(text || "");
    const list = [];
    for (const m of source.matchAll(/\S+/g)) {
        const key = m[0].toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
        if (key) list.push({ key, end: m.index + m[0].length });
    }
    return { source, list };
}

function rest(source, list, index) {
    const from = index > 0 ? list[index - 1].end : 0;
    return source.slice(from).replace(/^[\s,.!?:;-]+/, "").trim();
}

function brandLength(list, i, strict) {
    for (let len = 1; len <= 4 && i + len <= list.length; len++) {
        const last = list[i + len - 1].key;
        if (!/r[aeiou]/.test(last)) continue;
        const joined = list.slice(i, i + len).map(w => w.key).join("");
        const dist = editDistance(sound(joined), TARGET);
        if (dist <= (strict ? 1 : 2)) return len;
    }
    return 0;
}

function findWake(transcript) {
    const { source, list } = words(transcript);

    for (let i = 0; i < Math.min(list.length, 4); i++) {
        if (HEY_WORDS.has(list[i].key)) {
            const len = brandLength(list, i + 1, false);
            if (len) return rest(source, list, i + 1 + len);
        }
    }
    const len = brandLength(list, 0, true);
    if (len) return rest(source, list, len);

    return null;
}

const QUESTION_START =
    /^(who|whom|whose|what|when|where|why|how|which|is|are|am|do|does|did|can|could|will|would|should|shall|may|have|has)\b/i;

function cleanTranscript(text) {
    let out = String(text || "").replace(/\s+/g, " ").trim();
    if (!out) return "";

    out = out.replace(
        /\b(?:see|sea|c|cee|si|she|cm)\s*-?\s*(?:my|mai|y)\s*-?\s*(?:roots?|routes?)\b|\bcmy\s*roots?\b|\bcmyroots?\b/gi,
        "cMyRoots"
    );

    out = out
        .replace(/\bi\b/g, "I")
        .replace(/\bi'm\b/gi, "I'm")
        .replace(/\bmy self\b/gi, "myself")
        .replace(/\bgrand (father|mother|son|daughter|pa|ma)\b/gi, "grand$1")
        .replace(/\s+([?.!,])/g, "$1");

    if (!out.startsWith("cMyRoots")) out = out.charAt(0).toUpperCase() + out.slice(1);

    if (!/[?.!]$/.test(out)) {
        out += QUESTION_START.test(out) ? "?" : "";
    }
    return out;
}

module.exports = { findWake, cleanTranscript };