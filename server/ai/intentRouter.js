const { RELATIONSHIP_MAP } = require("./relationshipMap");

const ALIASES = {
    dad: "father",
    appa: "father",
    "அப்பா": "father",

    mom: "mother",
    amma: "mother",
    "அம்மா": "mother",

    anna: "brother",
    thambi: "brother",
    "அண்ணன்": "brother",
    "தம்பி": "brother",

    akka: "sister",
    thangachi: "sister",
    "அக்கா": "sister",
    "தங்கை": "sister",

    grandpa: "grandfather",
    thatha: "grandfather",
    "தாத்தா": "grandfather",

    grandma: "grandmother",
    paati: "grandmother",
    "பாட்டி": "grandmother",

    kanavar: "husband",
    manaivi: "wife",
    magan: "son",
    magal: "daughter",

    "father in law": "father-in-law",
    "mother in law": "mother-in-law",
    "brother in law": "brother-in-law",
    "sister in law": "sister-in-law",
    "son in law": "son-in-law",
    "daughter in law": "daughter-in-law"
};

function normalize(text) {
    return text
        .toLowerCase()
        .trim()
        .replace(/[’‘]/g, "'")
        .replace(/[?!.,]+$/g, "")
        .replace(/\s+/g, " ");
}

function resolveRelation(word) {
    const relation = Object.hasOwn(ALIASES, word)
        ? ALIASES[word]
        : word;

    return Object.hasOwn(RELATIONSHIP_MAP, relation)
        ? relation
        : null;
}

function detectIntent(message) {

    if (
        typeof message !== "string" ||
        !message.trim() ||
        message.length > 500
    ) {
        return { intent: "INVALID_INPUT" };
    }

    const text = normalize(message);

    // 1. Greeting
    if (/^(hi|hello|hey|vanakkam|வணக்கம்)$/.test(text)) {
        return { intent: "GREETING" };
    }

    // 2. Family count
    if (
        /^(how many family members do i have|how many members are in my family)$/.test(text)
    ) {
        return { intent: "FAMILY_COUNT" };
    }

    // 3. Family members
    if (
        /^(show my family members|list my family members|who are my family members)$/.test(text)
    ) {
        return { intent: "FAMILY_MEMBERS" };
    }

    // 4. Connection path
    const connectionMatch = text.match(
        /^show (?:my )?connection path (?:with|to) (.+)$/
    );

    if (connectionMatch) {
        return {
            intent: "CONNECTION_PATH",
            personName: connectionMatch[1]
        };
    }

    // 5. Named relationship
    const nameMatch =
        text.match(/^how is (.+) related to me$/) ||
        text.match(/^who is (.+) to me$/) ||
        text.match(/^(.+) enakku enna relation$/);

    if (nameMatch) {
        return {
            intent: "FIND_RELATIONSHIP",
            personName: nameMatch[1]
        };
    }

    // 6. Extract relationship phrase
    let phrase = text
        .replace(/^(who is my|who are my|what is my|tell me my)\s+/, "")
        .replace(/^(enoda|ennoda|en|my)\s+/, "")
        .replace(/^(என்|என்னுடைய)\s+/, "")
        .replace(/(?:'s name| name| peru enna| yaaru| yaru| யார்)$/, "")
        .trim();

    // 7. Direct and extended relationships
    const relation = resolveRelation(phrase);

    if (relation) {

        const paths = RELATIONSHIP_MAP[relation];

        if (paths.length === 1 && paths[0].length === 1) {
            return {
                intent: "FIND_RELATION",
                relation: paths[0][0]
            };
        }

        return {
            intent: "FIND_RELATION_BY_LABEL",
            relation,
            paths
        };
    }

    // 8. Dynamic relationship chains
    phrase = phrase
        .replace(/'s\s+/g, " ")
        .replace(/\b(oda|udaiya)\b/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    const words = phrase.split(" ");
    const path = [];

    for (const word of words) {

        const relation = resolveRelation(word);

        if (!relation) {
            return { intent: "LLM_REQUIRED" };
        }

        const paths = RELATIONSHIP_MAP[relation];

        // Ambiguous relationship chains need clarification
        if (paths.length !== 1) {
            return { intent: "LLM_REQUIRED" };
        }

        path.push(...paths[0]);
    }

    if (path.length > 0 && path.length <= 20) {
        return {
            intent: "FIND_RELATION_BY_PATH",
            path
        };
    }

    return { intent: "LLM_REQUIRED" };
}

module.exports = { detectIntent };