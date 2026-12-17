// server/ai/textNormalizer.js
// Cleans up a question before intent detection:
//   - lowercase, straight quotes, no trailing punctuation
//   - joins split words ("grand father" -> "grandfather", "brother in law" -> "brother-in-law")
//   - plurals and possessives ("sons" -> "son", "fathers" / "father's" -> "father")
//   - spelling mistakes ("fathr" -> "father") using edit distance against
//     the relationship vocabulary only (never against names or ordinary words)

const { RELATIONSHIP_MAP } = require("./relationshipMap");

const ALIASES = {
  dad: "father", daddy: "father", papa: "father", appa: "father", "அப்பா": "father",
  mom: "mother", mum: "mother", mommy: "mother", mummy: "mother", amma: "mother", "அம்மா": "mother",
  anna: "brother", thambi: "brother", "அண்ணன்": "brother", "தம்பி": "brother",
  akka: "sister", thangachi: "sister", thangai: "sister", "அக்கா": "sister", "தங்கை": "sister",
  grandpa: "grandfather", granddad: "grandfather", thatha: "grandfather", "தாத்தா": "grandfather",
  grandma: "grandmother", granny: "grandmother", paati: "grandmother", "பாட்டி": "grandmother",
  kanavar: "husband", purushan: "husband", manaivi: "wife", magan: "son", magal: "daughter",
  kids: "child", kid: "child", children: "child", grandchildren: "grandchild",
  wives: "wife", parents: "parent", siblings: "sibling", spouses: "spouse",
  "co brother": "co-brother", "co sister": "co-sister",
};

const VOCAB = new Set([...Object.keys(RELATIONSHIP_MAP), ...Object.keys(ALIASES)]);

// Ordinary words that must never be "corrected" into a relation word
const STOP = new Set([
  "who", "is", "are", "my", "me", "the", "a", "an", "of", "and", "to", "what", "whats",
  "how", "many", "show", "list", "tell", "name", "names", "all", "i", "am", "do", "have",
  "family", "member", "members", "relation", "relationship", "related", "with", "please",
  "en", "enoda", "ennoda", "oda", "udaiya", "yaaru", "yaru", "peru", "enna", "sun", "some",
]);

function normalizeText(message) {
  return String(message || "")
    .toLowerCase()
    .normalize("NFC")
    .replace(/[’‘`´]/g, "'")
    .replace(/[“”"]/g, "")
    .replace(/[?!.,;:]+/g, " ")
    .replace(/\bgreat[\s-]+grand[\s-]*(father|mother|son|daughter|parent|child)\b/g, "great-grand$1")
    .replace(/\bgrand[\s-]+(father|mother|son|daughter|parent|child|children|pa|ma)\b/g, "grand$1")
    .replace(/\b(father|mother|brother|sister|son|daughter)s?[\s-]+in[\s-]+laws?\b/g, "$1-in-law")
    .replace(/\bco[\s-]+(brother|sister)\b/g, "co-$1")
    .replace(/\s+/g, " ")
    .trim();
}

// Damerau-Levenshtein (optimal string alignment) distance
function editDistance(a, b) {
  const A = [...a];
  const B = [...b];
  const d = Array.from({ length: A.length + 1 }, (_, i) => [i, ...Array(B.length).fill(0)]);
  for (let j = 0; j <= B.length; j++) d[0][j] = j;
  for (let i = 1; i <= A.length; i++) {
    for (let j = 1; j <= B.length; j++) {
      const cost = A[i - 1] === B[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && A[i - 1] === B[j - 2] && A[i - 2] === B[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[A.length][B.length];
}

/**
 * Map one word to a relationship word.
 * Returns { relation, corrected } or null.
 */
function correctToken(raw, { allowFuzzy = true } = {}) {
  let w = String(raw || "").trim().    // "great great grand daughter" / "great-great grand-daughter" -> "great-great-granddaughter"
replace(/\b((?:great[\s-]+)+)grand[\s-]*(father|mother|son|daughter|parent|child|children|nephew|niece)(s?)\b/g,
      (_, greats, who, plural) => "great-".repeat(greats.match(/great/g).length) + "grand" + (who === "children" ? "child" : who) + plural);
  if (!w) return null;

  const resolve = (x) => {
    const r = Object.hasOwn(ALIASES, x) ? ALIASES[x] : x;
    return Object.hasOwn(RELATIONSHIP_MAP, r) ? r : null;
  };

  // exact
  let r = resolve(w);
  if (r) return { relation: r, corrected: false };

  // plural / possessive without apostrophe: sons, fathers, nieces
  if (w.length > 3 && w.endsWith("s")) {
    r = resolve(w.slice(0, -1));
    if (r) return { relation: r, corrected: false };
  }

  if (!allowFuzzy || STOP.has(w) || w.length < 4) return null;

  // spelling mistakes: 1 edit for words up to 7 letters, 2 for longer words;
  // must be a unique best match
  const max = w.length <= 7 ? 1 : 2;
  let best = null;
  let bestDist = Infinity;
  let tie = false;
  for (const v of VOCAB) {
    if (v.includes(" ") || Math.abs(v.length - w.length) > max) continue;
    const dist = Math.min(
      editDistance(w, v),
      w.endsWith("s") ? editDistance(w.slice(0, -1), v) : Infinity
    );
    const target = resolve(v);
    if (dist < bestDist) { best = target; bestDist = dist; tie = false; }
    else if (dist === bestDist && target !== best) tie = true;
  }
  if (best && bestDist <= max && !tie) return { relation: best, corrected: true };
  return null;
}

module.exports = { normalizeText, correctToken, editDistance, ALIASES };