// server/ai/actionParser.js
// Understands commands that CREATE a relationship request, typed or spoken:
//
//   "add Ravi as my brother, email ravi@gmail.com"
//   "make a request to brother relation with ravi at gmail dot com"
//   "send a sister request to Lakshmi"
//   "invite my brother Ravi Kumar ravi.kumar@gmail.com"
//   "add Murugan as guru's father"
//   "Ravi-ah en anna-va add pannu, mail ravi@gmail.com"
//
// It only EXTRACTS fields. Nothing is sent from here: the user always confirms first.

const { correctToken } = require("./textNormalizer");

// Relations the tree supports for requests (same keys as RELATIONS in familyTree.js)
const REQUEST_RELATIONS = {
    father: "Father", mother: "Mother",
    son: "Son", daughter: "Daughter",
    brother: "Brother", sister: "Sister",
    husband: "Husband", wife: "Wife", spouse: "Spouse"
};

const EXTRA_ALIASES = { bro: "brother", sis: "sister", partner: "spouse", anni: "sister" };

const ACTION_START =
    /^(?:(?:please|pls|plz|can you|could you|kindly|hey|ok|okay|cmyroots|now)\s+)*(?:add|invite|send|make|create|raise|connect|link|request)\b/i;
const ACTION_TANGLISH = /\b(add|request|invite)\s*(pannu|pannunga|anuppu|anupu|podu|kudu)\b/i;

const NOT_NAME = new Set([
    "a", "an", "the", "my", "me", "en", "your", "new", "request", "requests", "relation", "relationship",
    "with", "email", "mail", "id", "gmail", "address", "and", "to", "for", "as", "of", "send", "add", "invite",
    "make", "create", "please", "pls", "him", "her", "them", "his", "is", "at", "pannu", "pannunga", "anuppu",
    "podu", "kudu", "oda", "ah", "va", "relative", "member", "person", "someone", "family", "tree", "now", "this"
]);

/** "ravi at gmail dot com" / "ravi@gmail.com" -> "ravi@gmail.com" */
function extractEmail(message) {
    const text = String(message || "");

    const direct = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/);
    if (direct) return { email: direct[0].toLowerCase(), raw: direct[0] };

    const spoken = text.match(
        /([A-Za-z0-9._%+-]+(?:\s+(?:dot|underscore)\s+[A-Za-z0-9._%+-]+)*)\s+(?:at the rate(?: of)?|at)\s+([A-Za-z0-9-]+(?:\s*(?:\.|\bdot\b)\s*[A-Za-z0-9-]+)+)/i
    );
    if (!spoken) return null;

    const local = spoken[1]
        .replace(/\s+dot\s+/gi, ".")
        .replace(/\s+underscore\s+/gi, "_")
        .replace(/\s+/g, "");
    const domain = spoken[2]
        .replace(/\s*\bdot\b\s*/gi, ".")
        .replace(/\s+/g, "");
    const email = `${local}@${domain}`.toLowerCase();

    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? { email, raw: spoken[0] } : null;
}

function isActionCommand(message) {
    const text = String(message || "").trim();
    if (/^(how|what|why|where|when|who|can i|could i|is it)\b/i.test(text)) return false; // questions, not commands
    return ACTION_START.test(text) || ACTION_TANGLISH.test(text);
}

/** Relation word -> { key: "Brother", word: "brother" } (or unsupported label like "grandfather") */
function relationOf(word) {
    const w = String(word || "").toLowerCase().replace(/'s$/, "").replace(/(ah|va|ai)$/, (m) => (word.length > 5 ? "" : m));
    const alias = EXTRA_ALIASES[w] || w;
    const hit = correctToken(alias, { allowFuzzy: true });
    const relation = hit?.relation || (REQUEST_RELATIONS[alias] ? alias : null);
    if (!relation) return null;
    return { key: REQUEST_RELATIONS[relation] || null, word: relation };
}

function titleCase(name) {
    return name
        .split(" ")
        .map(part => (part === part.toLowerCase() ? part.charAt(0).toUpperCase() + part.slice(1) : part))
        .join(" ");
}

function cleanName(raw) {
    if (!raw) return null;
    const words = String(raw)
        .replace(/[^\p{L}\p{N}\s.'-]/gu, " ")
        .replace(/-(ah|a|va|ai)\b/gi, "")
        .split(/\s+/)
        .filter(Boolean);

    // trim filler words and relation words from both ends
    const bad = (w) => NOT_NAME.has(w.toLowerCase()) || Boolean(relationOf(w));
    while (words.length && bad(words[0])) words.shift();
    while (words.length && bad(words[words.length - 1])) words.pop();

    if (!words.length || words.length > 4) return null;
    if (words.some(w => /\d/.test(w) || w.length > 30)) return null;
    return titleCase(words.join(" ")).slice(0, 60);
}

/**
 * Parse a full command. Returns null if the message is not a request command.
 * { relation: "Brother"|null, relationWord, personName, email, subjectName }
 */
function parseRequestCommand(message) {

    if (!isActionCommand(message)) return null;

    const found = extractEmail(message);
    let text = String(message || "");
    if (found) text = text.replace(found.raw, " ");

    text = text
        .replace(/[?!,;:]+/g, " ")
        .replace(/\.(\s|$)/g, " ")
        .replace(/\b(e-?mail|mail)\s*(id|address)?\s*(is|:)?\s*$/i, " ")
        .replace(/\s+/g, " ")
        .trim();

    const lower = text.toLowerCase();
    let personName = null;
    let subjectName = null;
    let relation = null;

    // "as lakshmi's son" / "guru's father"
    const possessive = text.match(/\b([\p{L}][\p{L}.-]*(?:\s+[\p{L}][\p{L}.-]*)?)'s\s+([\p{L}-]+)/u);
    if (possessive && !/^(my|your|his|her)$/i.test(possessive[1])) {
        const rel = relationOf(possessive[2]);
        if (rel) {
            subjectName = cleanName(possessive[1].replace(/^(as|to|for)\s+/i, ""));
            relation = rel;
        }
    }

    // Relation: the first relation word in the sentence (after "my"/"as"/"en" if present)
    if (!relation) {
        const preferred = lower.match(/\b(?:my|as|en|ennoda|enoda)\s+([\p{L}-]+)/u);
        relation = (preferred && relationOf(preferred[1])) || null;
    }
    if (!relation) {
        for (const w of lower.split(" ")) {
            if (NOT_NAME.has(w)) continue;
            const rel = relationOf(w);
            if (rel) { relation = rel; break; }
        }
    }

    // Name patterns, most specific first
    const patterns = [
        /\b(?:named|name is|called)\s+([\p{L}][\p{L}.'-]*(?:\s+[\p{L}][\p{L}.'-]*){0,3})/iu,
        /\b(?:add|invite|connect|link)\s+(.+?)\s+as\s+/i,
        /\bmy\s+[\p{L}-]+\s+([\p{L}][\p{L}.'-]*(?:\s+[\p{L}][\p{L}.'-]*){0,3})\s*$/iu,
        /\b(?:to|for)\s+([\p{L}][\p{L}.'-]*(?:\s+[\p{L}][\p{L}.'-]*){0,3}?)(?:\s+(?:as|with|for|email|mail)\b|\s*$)/iu,
        /^([\p{L}][\p{L}.'-]*(?:\s+[\p{L}][\p{L}.'-]*)?)-?(?:ah|a)?\s+(?:en|enoda|ennoda|my)\s+/iu
    ];
    for (const pattern of patterns) {
        const m = text.match(pattern);
        const name = m && cleanName(m[1]);
        if (name && (!subjectName || name !== subjectName)) { personName = name; break; }
    }

    return {
        relation: relation?.key || null,
        relationWord: relation?.word || null,
        personName,
        email: found?.email || null,
        subjectName
    };
}

const YES = /^(yes|yeah|yep|yup|ok|okay|confirm|confirmed|send|send it|go ahead|do it|sure|sari|seri|aama|aamaa|ama|haan|ha|correct|right)\b/i;
const NO = /^(no|nope|cancel|stop|don't|dont|do not|venaam|vendam|vendaam|illa|wait)\b/i;

/**
 * A follow-up reply while a request card is open:
 * "ravi at gmail dot com", "his name is Ravi Kumar", "make it sister", "Ravi"
 * Returns only the fields it found (may be empty).
 */
function parseDraftReply(message, draft = {}) {
    const fields = {};
    const found = extractEmail(message);
    if (found) fields.email = found.email;

    let text = String(message || "");
    if (found) text = text.replace(found.raw, " ");
    text = text.replace(/[?!,;:]+/g, " ").replace(/\.(\s|$)/g, " ").replace(/\s+/g, " ").trim();

    const named = text.match(/\b(?:name is|named|called|it's|its|it is)\s+(.+)$/i);
    if (named && cleanName(named[1])) fields.personName = cleanName(named[1]);

    const words = text.toLowerCase().split(" ").filter(Boolean);
    const relWord = words.map(relationOf).find(Boolean);
    if (relWord && (words.length <= 3 || /\b(make it|change|relation|as)\b/i.test(text))) {
        fields.relation = relWord.key;
        fields.relationWord = relWord.word;
    }

    // A bare name when the card is waiting for one ("Ravi Kumar")
    if (!fields.personName && !fields.relation && !found && draft.missing?.includes("name")) {
        const name = cleanName(text);
        if (name && !YES.test(text) && !NO.test(text)) fields.personName = name;
    }

    return fields;
}

module.exports = {
    REQUEST_RELATIONS,
    extractEmail,
    isActionCommand,
    parseRequestCommand,
    parseDraftReply,
    YES,
    NO
};