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

// "first", "2nd", "number 3", "suggestion two", "last" -> 0-based index (-1 = last)
const ORDINALS = {
  first: 0, "1st": 0, one: 0, second: 1, "2nd": 1, two: 1, third: 2, "3rd": 2, three: 2,
  fourth: 3, "4th": 3, four: 3, fifth: 4, "5th": 4, five: 4, sixth: 5, "6th": 5, six: 5,
  seventh: 6, "7th": 6, seven: 6, eighth: 7, "8th": 7, eight: 7, ninth: 8, "9th": 8, nine: 8,
  tenth: 9, "10th": 9, ten: 9, last: -1,
};

function suggestionIndex(text) {
  const num = text.match(/\b(?:number|no|suggestion|#)\s*(\d{1,2})\b/);
  if (num) return Math.max(0, Number(num[1]) - 1);
  const word = text.match(/\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|sixth|6th|seventh|7th|eighth|8th|ninth|9th|tenth|10th|last)\b/) ||
    text.match(/\bsuggestions?\s+(one|two|three|four|five|six|seven|eight|nine|ten)\b/);
  return word ? ORDINALS[word[1]] : null;
}

// "who are all in my suggestions", "show my suggested people", "how is the first suggestion connected to me"
function suggestionIntent(text) {
  if (!/\bsuggest(?:ed|ion|ions)?\b/.test(text)) return null;
  const index = suggestionIndex(text);
  if (index !== null) return { intent: "SUGGESTION_DETAIL", index };
  // "how is Ravi related to me in my suggestions" is about Ravi, not the whole list
  const withoutTail = text.replace(/\s+(?:in|from) (?:my )?suggest(?:ed|ions?)(?: list)?$/, "");
  if (/\b(related|connected|relation)\b/.test(text) && !/\bsuggest/.test(withoutTail)) return null;
  return { intent: "SUGGESTIONS" };
}

// "how is nila related to ajithkumar", "what is nila to ravi", "relation between nila and ravi"
// -> two people, neither of them "me". Returns { personName, otherName } or null.
const SELF_WORDS = /^(me|myself|i|my self)$/;
function betweenNames(text) {
  const m =
    text.match(/^how (?:is|are|was) (.+?) (?:related|connected) (?:to|with) (.+)$/) ||
    text.match(/^how (.+?) (?:is|are|was) (?:related|connected) (?:to|with) (.+)$/) ||
    text.match(/^what is (.+?)(?:'s)? relation(?:ship)? (?:to|with) (.+)$/) ||
    text.match(/^(?:what is |what's )?(?:the )?relation(?:ship)? between (.+?) and (.+)$/) ||
    text.match(/^(?:who|what) is (.+?) to (.+)$/);
  if (!m) return null;
  const personName = m[1].replace(/^my\s+/, "").trim();
  const otherName = m[2].replace(/\s+(?:in (?:my|the|our) (?:family|tree)|please|pls)$/, "").trim();
  if (!personName || !otherName || SELF_WORDS.test(otherName) || /^my\b/.test(m[2])) return null;
  if (SELF_WORDS.test(personName)) return null;          // "how am i related to x" is handled elsewhere
  if (personName.split(" ").length > 4 || otherName.split(" ").length > 4) return null;
  return { personName, otherName };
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

  // 2b. The dashboard's "Suggestions" (how-to questions about them were answered by APP_HELP above)
  const suggestion = suggestionIntent(text);
  if (suggestion) return suggestion;

  // 3. Family count
  if (/\bhow many\b.*\b(family|members?|relatives?|people)\b/.test(text) || /^count (my )?(family|relatives)( members)?$/.test(text)) {
    return { intent: "FAMILY_COUNT" };
  }

  // 4. Family members
  if (/^(show|list|display|who are|tell me|give me)( me)?( all)?( of)?( my)? (family members|family member|family|relatives|members)( list)?$/.test(text)) {
    return { intent: "FAMILY_MEMBERS" };
  }

  // 4b. Two questions in one: "who is nila, how is she related to me?",
  //     "who is nila how she is related to me" -> ask about that one person
  const combined = text.match(
    /^(?:who is|who's|whos|tell me about) (.+?) (?:and |also |then )?(?:how|what) (?:(?:is|was|are) (?:he|she|they|him|her|this person|that person)|(?:he|she|they|this person|that person) (?:is|was|are))\b/
  );
  if (combined) {
    const name = combined[1].replace(/^my\s+/, "").trim();
    const asRelation = correctToken(name);
    if (asRelation && !/\s/.test(name)) return relationIntent(asRelation.relation, asRelation.corrected);
    return { intent: "FIND_RELATIONSHIP", personName: name };
  }

    // 4c. Two other people: "how is nila related to ajithkumar"
  const between = betweenNames(text);
  if (between) return { intent: "RELATION_BETWEEN", ...between };

  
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
    text.match(/^how is (.+?) (?:related|connected) (?:to|with) me(?: in my suggestions?)?$/) ||
    text.match(/^how (.+?) is (?:related|connected) (?:to|with) me$/) ||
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