// server/ai/aiService.js
// Hybrid pipeline:
//   1. local intent router (fast, free, handles spelling mistakes)
//   2. Gemini fallback ONLY for questions the router cannot understand
//      (enabled with AI_GEMINI_FALLBACK=true)
//   3. every intent is checked by the allowlist validator
//   4. answers come from the confirmed-relationship engine, never from the LLM

const { detectIntent } = require("./intentRouter");
const { extractIntent, answerHelp } = require("./providers/geminiProvider");
const { findHelpAnswer, GENERAL_HELP } = require("./appHelp");
const { parseDraftReply } = require("./actionParser");
const { buildRequestDraft } = require("./requestActions");
const { validateIntent } = require("./intentValidator");
const { formatConnections } = require("./connectionFormatter");
const { findWake } = require("./wakePhrase");

const {
    getFamilyContext,
    findFamilyMember,
    findRelationByPath,
    findRelationByLabel,
    findRelationship,
    getConnectionPath,
    getFamilyCount,
    getFamilyMembers,
    getSuggestions,
    findRelationBetween
} = require("./familyTools");

const UNKNOWN_ANSWER =
    "I couldn't understand that. Try asking things like \"Who is my grandfather?\", " +
    "\"Who is my sister's son?\" or \"How is Ravi related to me?\"";

const GEMINI_DAILY_LIMIT = Number(process.env.AI_GEMINI_DAILY_LIMIT) || 50;
const geminiUsage = new Map(); // username -> { day, count }   (use Redis when running several servers)

const GREETING_ANSWER = "Hi! How can I help you?";

function geminiEnabled(allowExternalTest) {
    return (
        process.env.AI_GEMINI_FALLBACK === "true" ||
        (allowExternalTest && process.env.AI_EXTERNAL_TEST_ENABLED === "true")
    );
}

function takeGeminiQuota(username) {
    const day = new Date().toISOString().slice(0, 10);
    const entry = geminiUsage.get(username);
    if (!entry || entry.day !== day) {
        geminiUsage.set(username, { day, count: 1 });
        return true;
    }
    if (entry.count >= GEMINI_DAILY_LIMIT) return false;
    entry.count += 1;
    return true;
}

function joinNames(names) {
    if (names.length <= 1) return names[0] || "";
    return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function treeNote(matches) {
    const outside = matches.filter(m => m.inYourTree === false).map(m => m.name);
    return outside.length
        ? ` (${joinNames(outside)} ${outside.length === 1 ? "is" : "are"} not in your tree yet, you can add them from Suggestions.)`
        : "";
}

function basisNote(matches) {
    return matches.every(m => m.basis === "confirmed")
        ? ""
        : " This is calculated from your confirmed relationships.";
}

// "guru is lakshmi's father and lakshmi is your sister, so guru is probably your father too."
function likelyExplanation(reason) {
    if (!reason) return "";
    const { parentName, parentWord, viaName, viaWord, viaType } = reason;
    const because = viaType === "spouse"
        ? ` ${parentName} is married to your ${viaWord} ${viaName}, `
        : ` ${parentName} is ${viaName}'s ${parentWord} and ${viaName} is your ${viaWord}, `;
    return because +
        `so ${parentName} is probably your ${parentWord} too, but that link isn't confirmed yet. ` +
        `Send ${parentName} a ${parentWord} request to make it confirmed.`;
}

function prefix(intent) {
    return intent.interpretedAs ? `(I understood "${intent.interpretedAs}".) ` : "";
}

function formatPathResult(result, description, intent) {

    if (!result.found) {
        return result.message || "I couldn't find this relationship in your family tree.";
    }

    const unique = [...new Map(result.matches.map(p => [p.id, p])).values()];
    const names = unique.map(p => p.name);
    const isPlural = names.length > 1;

    if (result.likely) {
        return (
            prefix(intent) +
            `I don't have a confirmed ${description} for you yet. ` +
            (isPlural
                ? `${joinNames(names)} are likely your ${description}.`
                : `${names[0]} is likely your ${description}.`) +
            likelyExplanation(unique[0].likelyReason) +
            treeNote(unique)
        );
    }

    return (
        prefix(intent) +
        (isPlural
            ? `I found ${names.length} people for your ${description}: ${joinNames(names)}.`
            : `Your ${description} is ${names[0]}.`) +
        basisNote(unique) +
        treeNote(unique)
    );
}

function formatRelationship(data, intent) {
    if (!data.found) return data.message;

    const chain = data.path.join("'s ");
    const route = data.path.length > 1 && chain !== data.relation ? ` (your ${chain})` : "";
    const basis = data.basis === "confirmed"
        ? " This is a confirmed relationship."
        : data.basis === "likely"
            ? likelyExplanation(data.likelyReason)
            : " This is calculated from your confirmed relationships." +
              (data.likelyRelation
                  ? ` ${data.name} is probably also your ${data.likelyRelation.label}.` + likelyExplanation(data.likelyRelation.reason)
                  : "");
    const tree = data.inYourTree ? "" : ` ${data.name} is not in your tree yet.`;
    const spelling = data.matchedBy === "spelling" ? `(I think you meant ${data.name}.) ` : "";

    // Stored data says "father's wife", the exact relation is probably "mother"
    if (data.likelyRelation && intent !== "CONNECTION_PATH") {
        const label = data.likelyRelation.label;
        return `${spelling}${data.name} is likely your ${label} (your ${data.relation}). ` +
            `That isn't confirmed yet. Send ${data.name} a ${label} request to make it confirmed.${tree}`;
    }

    if (intent === "CONNECTION_PATH") {
        const is = data.basis === "likely" ? "is likely" : "is";
        return `${spelling}Your connection to ${data.name}: ${data.persons.join(" → ")}. ${data.name} ${is} your ${data.relation}.${basis}${tree}`;
    }
    const is = data.basis === "likely" ? "is likely" : "is";
    return `${spelling}${data.name} ${is} your ${data.relation}${route}.${basis}${tree}`;
}

// ---------- Two other people ("how is Nila related to Ajithkumar?") ----------

// "Nila is Ajithkumar's granddaughter (his son's daughter).
//  Path: Ajithkumar → balajiii → Nila."
function formatBetween(data) {
    if (!data.found) return data.message;

    const owner = data.otherIsViewer ? "your" : `${data.otherName}'s`;
    const pronoun = data.otherIsViewer ? "your"
        : data.otherGender === "M" ? "his"
        : data.otherGender === "F" ? "her"
        : "their";
    const chain = data.path.join("'s ");
    const route = data.path.length > 1 && chain !== data.relation ? ` (${pronoun} ${chain})` : "";
    const is = data.basis === "likely" ? "is likely" : "is";
    const basis = data.basis === "confirmed"
        ? " This is a confirmed relationship."
        : data.basis === "likely"
            ? " This uses a link that isn't confirmed yet."
            : " This is calculated from confirmed relationships.";
    const spelling = data.matchedBy === "spelling" ? `(I think you meant ${data.name} and ${data.otherName}.) ` : "";

    return `${spelling}${data.name} ${is} ${owner} ${data.relation}${route}. ` +
        `Path: ${data.persons.join(" → ")}.${basis}`;
}

// ---------- Suggestions ("who are all in my suggestions?") ----------

const NO_SUGGESTIONS =
    "You have no suggestions right now. New suggestions appear when your relatives add their family members.";

const ORDINAL_WORDS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const ordinalWord = (i) => ORDINAL_WORDS[i] || `number ${i + 1}`;

// "Ravi (your cousin, through Lakshmi)"  /  "Meena (possibly your wife, through Arun)"
function suggestionLine(s) {
    const via = s.viaName ? `through ${s.viaName}` : "";
    if (!s.relation) return via ? `${s.name} (${via})` : s.name;
    const rel = s.type === "person" ? `your ${s.relation}` : `possibly your ${s.relation}`;
    return `${s.name} (${rel}${via ? `, ${via}` : ""})`;
}

function formatSuggestions(list) {
    if (!list.length) return NO_SUGGESTIONS;

    const shown = list.slice(0, 8).map(suggestionLine);
    const more = list.length > shown.length ? ` and ${list.length - shown.length} more` : "";
    const intro = list.length === 1
        ? "You have 1 suggestion: "
        : `You have ${list.length} suggestions: `;

    return `${intro}${joinNames(shown)}${more}. ` +
        `Ask "How is the first suggestion connected to me?" to hear the full path, ` +
        `or open Suggestions on the dashboard to add them.`;
}

function formatSuggestionDetail(list, index) {
    if (!list.length) return { answer: NO_SUGGESTIONS, data: null };

    const position = index === -1 ? list.length - 1 : index;
    const pick = list[position];

    if (!pick) {
        return {
            answer: `You have only ${list.length} ${list.length === 1 ? "suggestion" : "suggestions"}: ` +
                `${joinNames(list.map(s => s.name))}. Which one do you want to know about?`,
            data: null
        };
    }

    const label = `Your ${ordinalWord(position)} suggestion is ${pick.name}. `;

    if (!pick.found) {
        return {
            answer: label + (pick.viaName ? `${pick.name} is connected to you through ${pick.viaName}.` : "") +
                ` Open Suggestions on the dashboard to add ${pick.name}.`,
            data: null
        };
    }

    // Describe the path with what it proves, then the dashboard's guess for spouse / child suggestions
    const data = { ...pick, relation: pick.pathLabel || pick.relation };
    const maybe = pick.type !== "person" && pick.relation && pick.relation !== data.relation
        ? ` ${pick.name} may be your ${pick.relation}. Accept the suggestion to send a request.`
        : "";

    return { answer: label + formatRelationship(data, "CONNECTION_PATH") + maybe, data };
}

function isDraft(draft) {
    return draft && typeof draft === "object" && draft.type === "relationship_request";
}

async function processMessage(
    username,
    message,
    { allowExternalTest = false, draft = null } = {}
) {

    if (typeof username !== "string" || !username.trim()) {
        throw new Error("Authenticated username is required");
    }

    if (typeof message !== "string" || !message.trim() || message.length > 500) {
        return { intent: "INVALID_INPUT", source: "local", answer: "Please enter a valid question within 500 characters.", connections: [] };
    }

    // A request card is open: "ravi at gmail dot com", "his name is Ravi", "make it sister"
    if (isDraft(draft)) {
        const update = parseDraftReply(message, draft);
        if (Object.keys(update).length) {
            const merged = {
                relation: draft.relation || null,
                personName: draft.toName || null,
                email: draft.toEmail || null,
                subjectName: draft.subjectName || null,
                ...update
            };
            // A new name means a new person: forget the old email unless a new one was given too
            if (update.personName && !update.email && draft.toName && update.personName !== draft.toName) merged.email = null;
            const result = await buildRequestDraft(username, merged);
            return { intent: "RELATIONSHIP_REQUEST", source: "local", answer: result.answer, connections: [], action: result.action };
        }
    }

    // "Hey cMyRoots" (heard as "hey see my routes" etc.) in front of a question:
    // answer the question; on its own it is just a greeting.
    const afterWake = findWake(message);
    if (afterWake !== null) {
        if (!afterWake) {
            return { intent: "GREETING", source: "local", answer: GREETING_ANSWER, connections: [] };
        }
        message = afterWake;
    }

    let intent = detectIntent(message);
    let source = "local";

    // Gemini fallback for questions the local router could not understand
    if (intent.intent === "LLM_REQUIRED") {

        if (!geminiEnabled(allowExternalTest)) {
            return { intent: "UNKNOWN", source, answer: UNKNOWN_ANSWER, connections: [] };
        }

        if (!takeGeminiQuota(username)) {
            return {
                intent: "UNKNOWN",
                source,
                answer: "I can't understand free-form questions right now (daily limit reached). " + UNKNOWN_ANSWER,
                connections: []
            };
        }

        intent = await extractIntent(message);
        source = "gemini";
    }

    intent = validateIntent(intent);

    if (intent.intent === "UNKNOWN") {
        return { intent: "UNKNOWN", source, answer: UNKNOWN_ANSWER, connections: [] };
    }

    // Prepare a relationship request card (sent only after the user confirms)
    if (intent.intent === "RELATIONSHIP_REQUEST") {
        const result = await buildRequestDraft(username, intent);
        return { intent: "RELATIONSHIP_REQUEST", source, answer: result.answer, connections: [], action: result.action };
    }

    // How to use the app: local FAQ first, then Gemini with the app guide
    if (intent.intent === "APP_HELP") {
        const faq = findHelpAnswer(message);
        if (faq) {
            return { intent: "APP_HELP", source: "local", answer: faq.answer, connections: [] };
        }

        if (geminiEnabled(allowExternalTest) && (source === "gemini" || takeGeminiQuota(username))) {
            const text = await answerHelp(message);
            return {
                intent: "APP_HELP",
                source: "gemini",
                answer: text || GENERAL_HELP,
                connections: []
            };
        }

        return { intent: "APP_HELP", source, answer: GENERAL_HELP, connections: [] };
    }

    if (intent.intent === "GREETING") {
        return {
            intent: "GREETING",
            source,
            answer: GREETING_ANSWER,
            connections: []
        };
    }

    // Load the family once per question
    let context;
    try {
        context = await getFamilyContext(username);
    } catch (error) {
        if (error.code === "FAMILY_PROFILE_MISSING") {
            return {
                intent: intent.intent,
                source,
                answer: "Your family profile isn't ready yet. Add a relative on the tree page first.",
                connections: []
            };
        }
        throw error;
    }

    let answer;
    let data = null;

    switch (intent.intent) {

        case "FIND_RELATION":
            data = await findFamilyMember(username, intent.relation, context);
            answer = formatPathResult(data, intent.relation, intent);
            break;

        case "FIND_RELATION_BY_LABEL":
            data = await findRelationByLabel(username, intent.relation, context);
            answer = formatPathResult(data, intent.relation, intent);
            break;

        case "FIND_RELATION_BY_PATH":
            data = await findRelationByPath(username, intent.path, context);
            answer = formatPathResult(data, intent.path.join("'s "), intent);
            break;

        case "FIND_RELATIONSHIP":
            data = await findRelationship(username, intent.personName, context);
            answer = formatRelationship(data, intent.intent);
            break;

        case "CONNECTION_PATH":
            data = await getConnectionPath(username, intent.personName, context);
            answer = formatRelationship(data, intent.intent);
            break;

        case "RELATION_BETWEEN":
            data = await findRelationBetween(username, intent.personName, intent.otherName, context);
            answer = formatBetween(data);
            break;
            
        case "FAMILY_COUNT": {
            const count = await getFamilyCount(username, context);
            answer = `You have ${count} ${count === 1 ? "relative" : "relatives"} in your family tree.`;
            break;
        }

        case "FAMILY_MEMBERS": {
            const members = await getFamilyMembers(username, context);
            answer = members.length
                ? `Your family tree has ${joinNames(members.map(p => p.name))}.`
                : "Your family tree has no relatives yet.";
            break;
        }

                case "SUGGESTIONS": {
            const list = await getSuggestions(username, context);
            answer = formatSuggestions(list);
            // One connection card per suggestion (first five)
            data = {
                found: list.length > 0,
                matches: list
                    .filter(s => s.found)
                    .slice(0, 5)
                    .map(s => ({ ...s, relation: s.pathLabel || s.relation }))
            };
            break;
        }

        case "SUGGESTION_DETAIL": {
            const list = await getSuggestions(username, context);
            const detail = formatSuggestionDetail(list, intent.index);
            answer = detail.answer;
            data = detail.data;
            break;
        }

        default:
            answer = UNKNOWN_ANSWER;
    }

    return {
        intent: intent.intent,
        source,
        answer,
        connections: formatConnections(intent.intent, data)
    };
}

module.exports = { processMessage };