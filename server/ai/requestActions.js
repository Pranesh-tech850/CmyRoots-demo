// server/ai/requestActions.js
// The assistant can PREPARE a relationship request ("add Ravi as my brother,
// ravi@gmail.com") and SEND it after the user confirms.
//
// Safety rules:
//  - buildRequestDraft never sends anything. It returns a card for the user to check.
//  - Nothing from the browser is trusted: on confirm, names are resolved again
//    on the server and createRequest runs all the normal tree checks
//    (connected family only, duplicates, gender, conflicts).

const { getFamilyContext, matchPersons } = require("./familyTools");
const { REQUEST_RELATIONS } = require("./actionParser");
const { userId, sendRelationshipRequest } = require("../familyTree");

const RELATION_LIST = "Father, Mother, Brother, Sister, Son, Daughter, Husband or Wife";
const VALID_RELATIONS = new Set(Object.values(REQUEST_RELATIONS));
const isEmail = (v) => typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);

function unsupportedNote(relationWord, ctx) {
    if (!relationWord) return null;
    if (/grand(father|mother|parent)/.test(relationWord)) {
        const parents = ctx.graph.parentsOf(ctx.viewerId).map(id => ctx.graph.name(id));
        const word = relationWord.includes("mother") ? "mother" : "father";
        return parents.length
            ? `Grandparents are added through a parent. Try: "add <name> as ${parents[0]}'s ${word}".`
            : "Grandparents are added through a parent, so add your father or mother first.";
    }
    const article = /^[aeiou]/i.test(relationWord) ? "an" : "a";
    return `I can only send ${RELATION_LIST} requests. For ${article} ${relationWord}, add them through the right relative, for example "add Kumar as <your father's name>'s brother".`;
}

/**
 * fields: { relation, relationWord, personName, email, subjectName }
 * Returns { answer, action } or { answer, action: null } when it can't continue.
 */
async function buildRequestDraft(username, fields = {}) {

    let ctx;
    try {
        ctx = await getFamilyContext(username);
    } catch (error) {
        if (error.code === "FAMILY_PROFILE_MISSING") {
            return { answer: "Your family profile isn't ready yet. Open the Tree page once, then try again.", action: null };
        }
        throw error;
    }

    const relation = VALID_RELATIONS.has(fields.relation) ? fields.relation : null;
    const note = relation ? null : unsupportedNote(fields.relationWord, ctx);

    // Who the new person is related to: you, or someone in your family ("guru's father")
    let subjectId = ctx.viewerId;
    let subjectName = null;

    if (fields.subjectName) {
        const { matches, self } = matchPersons(ctx, fields.subjectName);
        if (!self) {
            if (matches.length === 0) {
                return { answer: `I couldn't find "${fields.subjectName}" in your family, so I didn't prepare the request.`, action: null };
            }
            if (matches.length > 1) {
                return {
                    answer: `More than one person matches "${fields.subjectName}": ${matches.slice(0, 5).map(p => p.name).join(", ")}. Please say the full name.`,
                    action: null
                };
            }
            subjectId = matches[0].id;
            subjectName = matches[0].name;
        }
    }

    // Recipient: an email address, or an existing registered family member by name
    const email = isEmail(fields.email) ? fields.email.toLowerCase() : null;
    let toId = null;
    let toName = fields.personName ? String(fields.personName).slice(0, 60) : null;

    if (!email && toName) {
        const { matches } = matchPersons(ctx, toName);
        const registered = matches.filter(p => p.id.startsWith("user:"));
        if (registered.length === 1 && matches.length === 1) {
            toId = registered[0].id;
            toName = registered[0].name;
        }
    }

    if (toId && toId === subjectId) {
        return { answer: "A person can't be related to themselves. Please check the name.", action: null };
    }

    const missing = [];
    if (!relation) missing.push("relation");
    if (!toId && !toName) missing.push("name");
    if (!toId && !email) missing.push("email");

    const action = {
        type: "relationship_request",
        relation,
        toName,
        toEmail: email,
        existingMember: Boolean(toId),
        subjectName,
        missing,
        note
    };

    const forWhom = subjectName ? `${subjectName}'s ` : "your ";
    let answer;

    if (missing.includes("relation")) {
        answer = (note ? note + " " : "") + `Which relation should I request: ${RELATION_LIST}?`;
    } else if (missing.includes("name")) {
        answer = `Okay, a ${relation} request. What is ${forWhom}${relation.toLowerCase()}'s name?`;
    } else if (missing.includes("email")) {
        answer = `What is ${toName}'s email address? The invitation is sent there. ` +
            `You can type it or say it like "ravi at gmail dot com".`;
    } else {
        const who = toId ? `${toName} (already on cMyRoots)` : `${toName} (${email})`;
        answer = subjectName
            ? `Please confirm: send a request to add ${who} as ${subjectName}'s ${relation}. Press Send or say "yes".`
            : `Please confirm: send a ${relation} request to ${who}. Press Send or say "yes".`;
    }

    return { answer, action };
}

/**
 * Send a confirmed request. The card's fields are re-checked from scratch.
 */
async function confirmRequest({ username, userEmail, io, action }) {

    if (!action || action.type !== "relationship_request") {
        return { ok: false, error: "Unknown action" };
    }

    const draft = await buildRequestDraft(username, {
        relation: action.relation,
        personName: action.toName,
        email: action.toEmail,
        subjectName: action.subjectName
    });

    if (!draft.action) return { ok: false, error: draft.answer };
    if (draft.action.missing.length) return { ok: false, error: draft.answer };

    const ctx = await getFamilyContext(username);
    const d = draft.action;

    // Resolve ids on the server (never taken from the browser)
    let subjectId = ctx.viewerId;
    if (d.subjectName) subjectId = matchPersons(ctx, d.subjectName).matches[0]?.id || ctx.viewerId;

    let toId = null;
    if (d.existingMember) {
        const { matches } = matchPersons(ctx, d.toName);
        toId = matches.length === 1 ? matches[0].id : null;
    }

    const result = await sendRelationshipRequest({
        io,
        fromId: userId(username),
        senderEmail: userEmail,
        subjectId,
        toId,
        toEmail: toId ? undefined : d.toEmail,
        toName: d.toName,
        relation: d.relation
    });

    if (!result.ok) return { ok: false, error: result.error };

    const target = d.subjectName ? `${d.subjectName}'s ${d.relation}` : `your ${d.relation}`;
    return {
        ok: true,
        answer: toId
            ? `Done! I sent ${d.toName} a request to confirm them as ${target}. It will show on the tree once ${d.toName} accepts.`
            : `Done! I emailed ${d.toName} (${d.toEmail}) an invitation as ${target}. It will show on the tree once they accept.`
    };
}

module.exports = { buildRequestDraft, confirmRequest };