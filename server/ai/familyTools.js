// server/ai/familyTools.js
// Read-only family lookups for the AI assistant.
//
// Rules:
//  - Only confirmed relationships (family_relationships rows) are used.
//    Pending requests and guessed relationships are never used.
//  - The search scope is the viewer's connected family (the same people the
//    tree page and suggestions can show). People who are not yet added to the
//    viewer's own tree are marked inYourTree: false.
//  - Every answer says whether it is "confirmed" (one stored row) or
//    "derived" (calculated from confirmed rows only).
//  - If nothing is found that way, ONE fallback is tried: the parents of a
//    confirmed sibling are treated as "likely" your parents. Such answers are
//    always labelled "likely" and are never presented as confirmed.

const { readState } = require("../familyTreeStore");
const { RELATIONSHIP_MAP } = require("./relationshipMap");
const { editDistance } = require("./textNormalizer");
const { ConfirmedGraph, word } = require("../relationships/confirmedGraph");
const { visibleFor, connectedTo, userId, suggestionsFor } = require("../familyTree");
const { getUserRelationships } = require("../relationshipService");

const MAX_FRONTIER = 1000;

class FamilyProfileMissing extends Error {
    constructor() {
        super("Family profile not found");
        this.code = "FAMILY_PROFILE_MISSING";
    }
}

async function getFamilyContext(username) {

    if (typeof username !== "string" || !username.trim()) {
        throw new Error("Authenticated username is required");
    }

    const state = await readState();
    const viewerId = userId(username);

    if (!state.persons[viewerId]) {
        throw new FamilyProfileMissing();
    }

    const scope = connectedTo(state, viewerId);
    const visibleIds = visibleFor(state, viewerId);

    const persons = {};
    for (const id of scope) {
        const p = state.persons[id];
        if (p) persons[id] = { id, name: p.name, gender: p.gender || null };
    }

    const relationships = state.relationships.filter(
        r => persons[r.a] && persons[r.b]
    );

    return {
        state,
        viewerId,
        viewerName: state.persons[viewerId].name,
        persons,
        relationships,
        visibleIds,
        graph: new ConfirmedGraph(persons, relationships),
        likelyGraph: new ConfirmedGraph(persons, relationships, { assumeSiblingParents: true })
    };
}

async function getFamilyMembers(username, context = null) {
    const ctx = context || await getFamilyContext(username);

    return Object.values(ctx.persons)
        .filter(p => p.id !== ctx.viewerId && ctx.visibleIds.has(p.id));
}

async function getFamilyCount(username, context = null) {
    return (await getFamilyMembers(username, context)).length;
}

function stepBasis(steps) {
    if (steps.some(s => s.basis === "likely")) return "likely";
    return steps.length === 1 && steps[0].basis === "confirmed"
        ? "confirmed"
        : "derived";
}

// For a "likely" answer: which sibling and which parent it relies on
function likelyReason(graph, steps, ids) {
    const i = steps.findIndex(s => s.basis === "likely");
    if (i < 0) return null;
    return {
        viaType: steps[i].viaType || "sibling",
        // viaType "sibling": via = your sibling; viaType "spouse": via = your confirmed parent
        siblingName: graph.name(steps[i].via),
        siblingWord: word("sibling", graph.gender(steps[i].via)),
        viaName: graph.name(steps[i].via),
        viaWord: steps[i].viaType === "spouse"
            ? word("parent", graph.gender(steps[i].via))
            : word("sibling", graph.gender(steps[i].via)),
        parentId: ids[i + 1],
        parentName: graph.name(ids[i + 1]),
        parentWord: steps[i].word
    };
}

/**
 * Follow a chain such as ["mother", "father"] from the viewer.
 * Returns every person at the end of the chain with the exact path used.
 */
async function findRelationByPath(username, path, context = null) {

    if (!Array.isArray(path) || path.length === 0 || path.length > 20) {
        throw new Error("Invalid relationship path");
    }

    const ctx = context || await getFamilyContext(username);

    const strict = walkPath(ctx, ctx.graph, path);
    if (strict.found || strict.tooMany) return strict;

    // Fallback: parents of a confirmed sibling, labelled "likely"
    const likely = walkPath(ctx, ctx.likelyGraph, path);
    return likely.found ? { ...likely, likely: true } : strict;
}

function walkPath(ctx, graph, path) {

    const { viewerId } = ctx;

    let frontier = [{ id: viewerId, ids: [viewerId], steps: [] }];

    for (const relation of path) {

        const next = [];

        for (const item of frontier) {
            for (const edge of graph.related(item.id, relation)) {

                // never walk back through someone already on this chain
                if (item.ids.includes(edge.to)) continue;

                next.push({
                    id: edge.to,
                    ids: [...item.ids, edge.to],
                    steps: [...item.steps, {
                        word: word(edge.kind, graph.gender(edge.to)),
                        basis: edge.basis,
                        via: edge.via || null,
                        viaType: edge.viaType || null,
                        relIds: edge.relIds
                    }]
                });
            }
        }

        if (next.length === 0) {
            return {
                found: false,
                failedAt: relation,
                message: "I couldn't find this relationship among your confirmed family relationships."
            };
        }

        if (next.length > MAX_FRONTIER) {
            return {
                found: false,
                tooMany: true,
                message: "Too many matching people. Please be more specific."
            };
        }

        frontier = next;
    }

    // One entry per person (keep the first, shortest chain)
    const unique = new Map();
    for (const item of frontier) {
        if (item.id !== viewerId && !unique.has(item.id)) unique.set(item.id, item);
    }

    if (!unique.size) {
        return {
            found: false,
            message: "I couldn't find this relationship among your confirmed family relationships."
        };
    }

    return {
        found: true,
        depth: path.length,
        path,
        matches: [...unique.values()].map(item => ({
            id: item.id,
            name: graph.name(item.id),
            path: item.steps.map(s => s.word),
            persons: item.ids.map(id => graph.name(id)),
            personIds: item.ids,
            stepBases: item.steps.map(s => s.basis),
            basis: stepBasis(item.steps),
            likelyReason: likelyReason(graph, item.steps, item.ids),
            inYourTree: ctx.visibleIds.has(item.id)
        }))
    };
}

async function findFamilyMember(username, relation, context = null) {
    return findRelationByPath(username, [relation], context);
}

async function findRelationByLabel(username, relation, context = null) {

    if (typeof relation !== "string" || !Object.hasOwn(RELATIONSHIP_MAP, relation)) {
        return { found: false, message: "Unsupported relationship" };
    }

    const ctx = context || await getFamilyContext(username);
    const unique = new Map();
    const likelyOnly = new Map();

    for (const path of RELATIONSHIP_MAP[relation]) {

        const result = await findRelationByPath(username, path, ctx);

        if (!result.found) {
            if (result.tooMany) return result;
            continue;
        }

        const target = result.likely ? likelyOnly : unique;
        for (const person of result.matches) {
            if (!target.has(person.id)) {
                target.set(person.id, { ...person, relation, depth: person.path.length });
            }
        }
    }

    // Confirmed/derived answers win; "likely" answers are used only when there are none
    if (!unique.size && likelyOnly.size) {
        const matches = [...likelyOnly.values()];
        return { found: true, likely: true, relation, count: matches.length, matches };
    }

    const matches = [...unique.values()];

    if (!matches.length) {
        return {
            found: false,
            relation,
            message: `I couldn't find your ${relation} among your confirmed family relationships.`
        };
    }

    return { found: true, relation, count: matches.length, matches };
}

/**
 * A rough "sound" of a name, so a name the voice engine wrote as an English word
 * still matches: "womb", "warm", "whom", "home" and "Ohm" all become "om".
 */
function soundKey(text) {
    let w = String(text || "").toLowerCase().replace(/[^a-z]/g, "");
    if (!w) return "";
    w = w
        .replace(/^wh/, "h").replace(/^kn/, "n").replace(/^wr/, "r")
        .replace(/ph/g, "f").replace(/gh/g, "").replace(/mb$/, "m").replace(/ck/g, "k")
        .replace(/c(?=[eiy])/g, "s").replace(/[cq]/g, "k").replace(/z/g, "s")
        .replace(/([^aeiou])e$/, "$1")                 // silent final e: "home" -> "hom"
        .replace(/([aeiou])h/g, "$1")                  // "ohm" -> "om"
        .replace(/^h(?=[aeiou])/, "")                  // "hom" -> "om"
        .replace(/^w(?=[aeiou])/, "")                  // "womb" -> "om", "warm" -> "arm"
        .replace(/([aeiou])r(?=[^aeiou]|$)/g, "$1")    // "arm" -> "am" (r not pronounced)
        .replace(/[aou]+/g, "o")
        .replace(/[eiy]+/g, "i")
        .replace(/(.)\1+/g, "$1");
    return w;
}

/**
 * Match a spoken or typed name against the people in scope.
 * Exact name -> first name / part of name -> small spelling mistakes.
 */
function matchPersons(ctx, personName) {

    const query = String(personName || "").replace(/\s+/g, " ").trim().toLowerCase();
    const people = Object.values(ctx.persons).filter(p => p.id !== ctx.viewerId);
    const nameOf = p => String(p.name || "").replace(/\s+/g, " ").trim().toLowerCase();

    // The user asked about themselves ("who is balaji" when logged in as Balaji)
    if (["me", "myself", nameOf(ctx.persons[ctx.viewerId] || {})].includes(query)) {
        const sameName = people.filter(p => nameOf(p) === query);
        if (!sameName.length) return { matches: [], matchedBy: "self", self: true };
    }

    const exact = people.filter(p => nameOf(p) === query);
    if (exact.length) return { matches: exact, matchedBy: "exact" };

    const partial = people.filter(p =>
        nameOf(p).split(" ").some(part => part === query) ||
        (query.length >= 3 && nameOf(p).startsWith(query + " "))
    );
    if (partial.length) return { matches: partial, matchedBy: "partial" };

    // Sounds the same ("womb" / "warm" / "whom" -> Ohm): names the voice engine
    // wrote as ordinary English words
    const querySound = soundKey(query);
    if (querySound.length >= 2) {
        const sameSound = people.filter(p =>
            [nameOf(p), ...nameOf(p).split(" ")].some(part => soundKey(part) === querySound)
        );
        if (sameSound.length) return { matches: sameSound, matchedBy: "spelling" };
    }

    const max = query.length <= 4 ? 1 : 2;
    let best = Infinity;
    let fuzzy = [];
    for (const p of people) {
        const candidates = [nameOf(p), ...nameOf(p).split(" ")];
        const d = Math.min(...candidates.map(c => editDistance(query, c)));
        if (d > max) continue;
        if (d < best) { best = d; fuzzy = [p]; }
        else if (d === best) fuzzy.push(p);
    }
    return { matches: fuzzy, matchedBy: fuzzy.length ? "spelling" : null };
}

async function findRelationship(username, personName, context = null) {

    if (typeof personName !== "string" || !personName.trim()) {
        throw new Error("Person name is required");
    }

    const ctx = context || await getFamilyContext(username);
    const { matches, matchedBy, self } = matchPersons(ctx, personName);

    if (self) {
        return {
            found: false,
            self: true,
            message: `${ctx.viewerName} is you! Ask me about someone else, for example "Who is my grandfather?"`
        };
    }

    if (!matches.length) {
        return {
            found: false,
            message: `I couldn't find anyone named "${personName.trim()}" in your connected family.`
        };
    }

    const search = ctx.graph.searchFrom(ctx.viewerId);

    if (matches.length > 1) {
        const options = matches.slice(0, 6).map(p => {
            const d = ctx.graph.describeFrom(search, ctx.viewerId, p.id);
            return d ? `${p.name} (your ${d.label})` : p.name;
        });

        return {
            found: false,
            ambiguous: true,
            candidates: matches.map(p => ({ id: p.id, name: p.name })),
            message: `I found more than one person matching "${personName.trim()}": ${options.join(", ")}. Which one do you mean?`
        };
    }

    const target = matches[0];
    const strict = ctx.graph.describeFrom(search, ctx.viewerId, target.id);
    const likely = ctx.likelyGraph.describe(ctx.viewerId, target.id);

    // Use the likely route only when there is no confirmed route at all
    const described = strict || likely;

    if (!described) {
        return {
            found: false,
            message: `${target.name} is not connected to you through confirmed relationships yet.`
        };
    }

    return {
        found: true,
        id: target.id,
        name: target.name,
        relation: described.label,
        basis: described.basis,
        depth: described.depth,
        path: described.path,
        persons: described.personPath.map(id => ctx.graph.name(id)),
        personIds: described.personPath,
        stepBases: described.steps.map(s => s.basis),
        steps: described.steps,
        inYourTree: ctx.visibleIds.has(target.id),
        matchedBy,
        likelyReason: likelyReason(ctx.likelyGraph, described.steps, described.personPath),
        // A confirmed route exists, but a shorter "likely" one says more (e.g. "father")
        likelyRelation: strict && likely && likely.basis === "likely" && likely.label !== strict.label
            ? { label: likely.label, reason: likelyReason(ctx.likelyGraph, likely.steps, likely.personPath) }
            : null
    };
}

/**
 * The people shown under "Suggestions" on the dashboard (same list, same order),
 * each with the path that connects them to the user.
 */
async function getSuggestions(username, context = null) {

    const ctx = context || await getFamilyContext(username);
    const list = suggestionsFor(ctx.state, ctx.viewerId, getUserRelationships(ctx.state, ctx.viewerId));
    const search = ctx.graph.searchFrom(ctx.viewerId);

    return list.map((s, index) => {
        let described = null;
        try {
            described =
                ctx.graph.describeFrom(search, ctx.viewerId, s.personId) ||
                ctx.likelyGraph.describe(ctx.viewerId, s.personId);
        } catch {
            described = null; // person outside the connected family: list them without a path
        }

        return {
            found: Boolean(described),
            index,
            id: s.personId,
            name: s.personName,
            type: s.suggestionType,            // "person" | "spouse" | "child"
            viaName: s.viaName || "",
            relation: s.relation || described?.label || null,  // what the dashboard shows
            pathLabel: described?.label || null,               // what the path itself proves
            basis: described?.basis || "derived",
            depth: described?.depth ?? s.depth ?? null,
            path: described?.path || [],
            persons: described ? described.personPath.map(id => ctx.graph.name(id)) : [],
            personIds: described?.personPath || [],
            stepBases: described ? described.steps.map(step => step.basis) : [],
            steps: described?.steps || [],
            inYourTree: false,
            matchedBy: null,
            likelyReason: described ? likelyReason(ctx.likelyGraph, described.steps, described.personPath) : null,
            likelyRelation: null
        };
    });
}

// One name -> one person (the user themself is allowed here)
function pickPerson(ctx, name) {
    const { matches, matchedBy, self } = matchPersons(ctx, name);
    if (self) return { person: ctx.persons[ctx.viewerId], matchedBy: "exact" };
    if (!matches.length) return { error: `I couldn't find anyone named "${String(name).trim()}" in your family.` };
    if (matches.length > 1) {
        return { error: `More than one person matches "${String(name).trim()}": ${matches.slice(0, 5).map(p => p.name).join(", ")}. Please say the full name.` };
    }
    return { person: matches[0], matchedBy };
}

/**
 * How personName is related to otherName (neither has to be the user):
 * "how is Nila related to Ajithkumar" -> Nila is Ajithkumar's granddaughter,
 * path Ajithkumar -> balajiii -> Nila.
 */
async function findRelationBetween(username, personName, otherName, context = null) {

    const ctx = context || await getFamilyContext(username);

    const a = pickPerson(ctx, personName);
    if (a.error) return { found: false, message: a.error };
    const b = pickPerson(ctx, otherName);
    if (b.error) return { found: false, message: b.error };

    if (a.person.id === b.person.id) {
        return { found: false, message: `${a.person.name} and ${b.person.name} are the same person.` };
    }

    // Walk FROM the other person TO the person asked about
    const search = ctx.graph.searchFrom(b.person.id);
    const described =
        ctx.graph.describeFrom(search, b.person.id, a.person.id) ||
        ctx.likelyGraph.describe(b.person.id, a.person.id);

    if (!described) {
        return {
            found: false,
            message: `${a.person.name} and ${b.person.name} are not connected through confirmed relationships yet.`
        };
    }

    return {
        found: true,
        id: a.person.id,
        name: a.person.name,
        otherId: b.person.id,
        otherName: b.person.name,
        otherGender: b.person.gender || null,
        otherIsViewer: b.person.id === ctx.viewerId,
        relation: described.label,
        basis: described.basis,
        depth: described.depth,
        path: described.path,
        persons: described.personPath.map(id => ctx.graph.name(id)),
        personIds: described.personPath,
        stepBases: described.steps.map(st => st.basis),
        steps: described.steps,
        inYourTree: ctx.visibleIds.has(a.person.id),
        matchedBy: [a.matchedBy, b.matchedBy].includes("spelling") ? "spelling" : "exact"
    };
}

async function getConnectionPath(username, personName, context = null) {
    return findRelationship(username, personName, context);
}

module.exports = {
    findRelationBetween,
    getSuggestions,
    FamilyProfileMissing,
    getFamilyContext,
    getFamilyMembers,
    getFamilyCount,
    findFamilyMember,
    findRelationByPath,
    findRelationByLabel,
    findRelationship,
    getConnectionPath,
    matchPersons
};