// server/ai/intentRouter.js
// Local (no AI) intent detection. Handles English, Tamil and Tanglish,
// plurals, "X of Y" phrasing and common spelling mistakes.
// Anything it cannot understand returns { intent: "LLM_REQUIRED" }.

const { RELATIONSHIP_MAP } = require("./relationshipMap");
const { normalizeText, correctToken } = require("./textNormalizer");
const { isHelpQuestion } = require("./appHelp");
const { parseRequestCommand } = require("./actionParser");

const MAX_PATH = 20;

function stripQuestion(text) {
  let phrase = text;
  let prev;
  do {
    prev = phrase;
    phrase = phrase
      .replace(/^(who is|who are|who's|whos|what is|what's|whats|tell me|show me|show|list|find|give me|name)\s+/, "")
      .replace(/^(the names? of|the)\s+/, "")
      .replace(/^(all )?(of )?(my|enoda|ennoda|ennudaya|en|என்|என்னுடைய)\s+/, "")
      .replace(/\s+(name|names|'s name|peru enna|peru|yaaru|yaru|யார்|please|pls)$/, "")
      .trim();
  } while (phrase !== prev);
  return phrase;
}

// "father of my mother" -> "mother father";  "sister oda son" -> "sister son"
function toSteps(phrase) {
  const ofParts = phrase.split(/\s+of\s+(?:my\s+)?/).filter(Boolean);
  const ordered = ofParts.length > 1 ? ofParts.reverse().join(" ") : phrase;
  return ordered
    .replace(/'s\b/g, " ")
    .replace(/\b(oda|udaiya|udaya|udiya)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

// "who is lakshmi", "tell me about Ravi Kumar", "lakshmi yaaru" -> a person's name
function nameQuestion(text) {
  const m =
    text.match(/^(?:who is|who's|whos|tell me about|who) (.+)$/) ||
    text.match(/^(.+) (?:yaaru|yaru|யார்)$/);
  if (!m) return null;
  const name = m[1].trim();
  if (/^(my|the|a|an|en|enoda|ennoda|your|this|that|it)\b/.test(name)) return null;
  if (name.split(" ").length > 4) return null;
  return name;
}

function relationIntent(relation, corrected) {
  const paths = RELATIONSHIP_MAP[relation];
  const extra = corrected ? { interpretedAs: relation } : {};
  if (paths.length === 1 && paths[0].length === 1) {
    return { intent: "FIND_RELATION", relation: paths[0][0], ...extra };
  }
  return { intent: "FIND_RELATION_BY_LABEL", relation, paths, ...extra };
}

function detectIntent(message) {
  if (typeof message !== "string" || !message.trim() || message.length > 500) {
    return { intent: "INVALID_INPUT" };
  }

  // 0. Commands that create a relationship request ("add Ravi as my brother, ravi@gmail.com").
  //    Parsed from the raw message so email addresses keep their dots.
  const command = parseRequestCommand(message);
  if (command) {
    return { intent: "RELATIONSHIP_REQUEST", ...command };
  }

  // `text` must be created BEFORE any check below uses it
  const text = normalizeText(message);

  // 1. Greeting
  if (/^(hi+|hello+|helo|hey+|hai|vanakkam|வணக்கம்|good (morning|afternoon|evening))( there| cmyroots| ai)?$/.test(text)) {
    return { intent: "GREETING" };
  }

  // 2. Questions about using the app ("how do I create my family tree?")
  if (isHelpQuestion(text)) {
    return { intent: "APP_HELP", question: message.trim().slice(0, 500) };
  }

  // 3. Family count
  if (/\bhow many\b.*\b(family|members?|relatives?|people)\b/.test(text) || /^count (my )?(family|relatives)( members)?$/.test(text)) {
    return { intent: "FAMILY_COUNT" };
  }

  // 4. Family members
  if (/^(show|list|display|who are|tell me|give me)( me)?( all)?( of)?( my)? (family members|family member|family|relatives|members)( list)?$/.test(text)) {
    return { intent: "FAMILY_MEMBERS" };
  }

  // 5. Connection path
  const connection =
    text.match(/^(?:show|explain|find|give)?\s*(?:me )?(?:my )?(?:connection|relation|relationship) path (?:with|to|for) (.+)$/) ||
    text.match(/^how am i connected (?:with|to) (.+)$/) ||
    text.match(/^path (?:to|with) (.+)$/);
  if (connection) {
    return { intent: "CONNECTION_PATH", personName: connection[1].trim() };
  }

  // 6. Named relationship
  const named =
    text.match(/^how is (.+) related to me$/) ||
    text.match(/^how am i related to (.+)$/) ||
    text.match(/^what is my relation(?:ship)? (?:with|to) (.+)$/) ||
    text.match(/^(?:who|what) is (.+) to me$/) ||
    text.match(/^(.+) (?:enakku|ennaku|எனக்கு) (?:enna|என்ன) (?:relation|uravu|உறவு)$/);
  if (named) {
    const name = named[1].replace(/^my\s+/, "").trim();
    // "who is my father to me" is still a relation question, not a name
    const asRelation = correctToken(name);
    if (asRelation && !/\s/.test(name)) return relationIntent(asRelation.relation, asRelation.corrected);
    return { intent: "FIND_RELATIONSHIP", personName: name };
  }

  // 7. Relationship phrase
  const phrase = stripQuestion(text);
  if (!phrase) return { intent: "LLM_REQUIRED" };

  // Spelling correction only when the question is clearly about "my ..." / "X's ...",
  // so ordinary words ("weather") are never turned into relations ("father").
  const allowFuzzy = /(^|\s)(my|en|enoda|ennoda|ennudaya|oda|udaiya|of|என்|என்னுடைய)(\s|$)|'s\b/.test(text) ||
    !/\s/.test(text);

  // Whole phrase is one label ("brother-in-law", "great-grandfather", "அப்பா")
  const whole = correctToken(phrase, { allowFuzzy });
  if (whole && !/\s/.test(phrase)) return relationIntent(whole.relation, whole.corrected);

  // 8. Chain of relation words
  const words = toSteps(phrase);
  const path = [];
  const interpreted = [];
  let corrected = false;

  for (const w of words) {
    const hit = correctToken(w, { allowFuzzy });
    if (!hit) {
      const name = nameQuestion(text);
      return name ? { intent: "FIND_RELATIONSHIP", personName: name } : { intent: "LLM_REQUIRED" };
    }

    const paths = RELATIONSHIP_MAP[hit.relation];
    // Words with more than one meaning (uncle, brother-in-law) need clarification inside a chain
    if (paths.length !== 1) return { intent: "LLM_REQUIRED" };

    path.push(...paths[0]);
    interpreted.push(hit.relation);
    corrected = corrected || hit.corrected;
  }

  if (path.length === 1) return relationIntent(interpreted[0], corrected);

  if (path.length > 1 && path.length <= MAX_PATH) {
    return {
      intent: "FIND_RELATION_BY_PATH",
      path,
      ...(corrected ? { interpretedAs: interpreted.join("'s ") } : {}),
    };
  }

  return { intent: "LLM_REQUIRED" };
}

module.exports = { detectIntent };