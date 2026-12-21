// server/familyTree.js
// Family-tree data is stored in PostgreSQL.
// Account and session data remain in PostgreSQL.
const { readState, commit } = require('./familyTreeStore');
const crypto = require('crypto');
const { sendRequestEmail } = require('./mailer');
const db = require('./db');
const { getUserRelationships, buildRelationshipGraph } = require('./relationshipService');

const REQUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FRONTEND_URL = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');

const RELATIONS = {
  Father: { kind: 'parent', gender: 'M' }, Mother: { kind: 'parent', gender: 'F' },
  Son: { kind: 'child', gender: 'M' }, Daughter: { kind: 'child', gender: 'F' },
  Brother: { kind: 'sibling', gender: 'M' }, Sister: { kind: 'sibling', gender: 'F' },
  Spouse: { kind: 'spouse' }, Husband: { kind: 'spouse', gender: 'M' }, Wife: { kind: 'spouse', gender: 'F' },
};

function cleanName(v) { return String(v || '').replace(/\s+/g, ' ').trim().slice(0, 60); }
function normName(v) { return cleanName(v).toLowerCase(); }
function normEmail(v) { return String(v || '').trim().toLowerCase(); }
function isEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v); }
function isUserId(v) { return typeof v === 'string' && v.startsWith('user:'); }
function userId(username) { return `user:${cleanName(username).toLowerCase()}`; }
function makePersonId() { return `person:${crypto.randomUUID()}`; }
function linkId(type, a, b) {
  if (type === 'parent') return `parent:${a}:${b}`;
  const [x, y] = [a, b].sort();
  return `${type}:${x}:${y}`;
}
function makeRelationship(type, a, b) {
  if (type !== 'parent' && b.localeCompare(a) < 0) [a, b] = [b, a];
  return { id: linkId(type, a, b), type, a, b };
}
// Adjacency index: id -> Set(neighbour ids). Rebuilt only when the relationship list changes,
// so graph searches cost O(people + links) instead of O(people x links).
const adjacencyCache = new WeakMap();
function adjacency(state) {
  const rels = state.relationships;
  const cached = adjacencyCache.get(rels);
  if (cached && cached.length === rels.length) return cached.map;
  const map = new Map();
  const add = (x, y) => { if (!map.has(x)) map.set(x, new Set()); map.get(x).add(y); };
  for (const r of rels) { add(r.a, r.b); add(r.b, r.a); }
  adjacencyCache.set(rels, { length: rels.length, map });
  return map;
}
function connectedTo(state, startId) {
  const adj = adjacency(state);
  const seen = new Set([startId]); const queue = [startId];
  for (let i = 0; i < queue.length; i++) {
    for (const next of adj.get(queue[i]) || []) {
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  return seen;
}
// ---- Per-person tree view ---------------------------------------------------------
// Everyone's tree starts with: themselves + the people they are DIRECTLY linked to +
// extended relatives they accepted. Anyone else who is linked to somebody they can already
// see (for example their father's father) is only SUGGESTED until they accept or ignore.
function viewOf(state, viewerId) {

    const v = (state.views || {})[viewerId] || {};

    return {
        accepted: Array.isArray(v.accepted)
            ? v.accepted : [],

        ignored: Array.isArray(v.ignored)
            ? v.ignored : [],

        ignoredSpouses: Array.isArray(v.ignoredSpouses)
            ? v.ignoredSpouses : [],

        ignoredChildren: Array.isArray(v.ignoredChildren)
            ? v.ignoredChildren : []
    };
}
function saveView(state, viewerId, view) {
  state.views = state.views || {};
  state.views[viewerId] = view;
}
function visibleFor(state, viewerId) {
  const adj = adjacency(state);
  const visible = new Set([viewerId, ...(adj.get(viewerId) || [])]);
  viewOf(state, viewerId).accepted.forEach(id => { if (state.persons[id]) visible.add(id); });
  // keep only people who are still connected to you through other visible people
  const reach = new Set([viewerId]); const queue = [viewerId];
  for (let i = 0; i < queue.length; i++) {
    for (const next of adj.get(queue[i]) || []) {
      if (visible.has(next) && !reach.has(next)) { reach.add(next); queue.push(next); }
    }
  }
  return reach;
}
// ---- Who may chat -----------------------------------------------------------------
// Two people can chat only while EACH has the other in their own tree: a confirmed direct
// relation, or an extended relative both of them accepted. Removing the person on either
// side ends the chat for both. Placeholder people without an account are never included.
function chatContactsOf(state, viewerId) {
  if (!state.persons[viewerId]) return [];
  return [...visibleFor(state, viewerId)]
    .filter(id => id !== viewerId && isUserId(id) && state.persons[id] && visibleFor(state, id).has(viewerId))
    .map(id => state.persons[id].name);
}
async function getChatContacts(username) {
  return chatContactsOf(await readState(), userId(username));
}
// personId -> the visible person they are linked through
function candidatesFor(state, viewerId) {
  const visible = visibleFor(state, viewerId);
  const ignored = new Set(viewOf(state, viewerId).ignored);
  const out = new Map();
  for (const r of state.relationships) {
    for (const [from, to] of [[r.a, r.b], [r.b, r.a]]) {
      if (visible.has(from) && !visible.has(to) && !ignored.has(to) && state.persons[to] && !out.has(to)) out.set(to, from);
    }
  }
  return out;
}
function spouseCandidatesFor(state, viewerId) {
    const candidates = new Map();
    const ignoredSpouses = new Set(
    viewOf(state, viewerId).ignoredSpouses
);

    // Find all children of the logged-in user
    const children = state.relationships
        .filter(r =>
            r.type === "parent" &&
            r.a === viewerId
        )
        .map(r => r.b);

    for (const childId of children) {

        // Find the other parent of each child
        const otherParents = state.relationships
            .filter(r =>
                r.type === "parent" &&
                r.b === childId &&
                r.a !== viewerId
            );

        for (const parent of otherParents) {

            const personId = parent.a;
            if (ignoredSpouses.has(personId)) continue;

if (!isUserId(personId)) continue;

const pendingRequest = state.requests.some(r =>
    isLive(r) &&
    RELATIONS[r.relation]?.kind === "spouse" &&
    (
        (r.subjectId === viewerId && r.toId === personId) ||
        (r.subjectId === personId && r.toId === viewerId)
    )
);

if (pendingRequest) continue;

            if (!state.persons[personId]) continue;

            // Check whether spouse relationship already exists
            const spouseExists = state.relationships.some(r =>
                r.type === "spouse" &&
                (
                    (r.a === viewerId && r.b === personId) ||
                    (r.b === viewerId && r.a === personId)
                )
            );

            if (!spouseExists && !validateRelationship(state, makeRelationship("spouse", viewerId, personId)) && !hasPendingPair(state, viewerId, personId) && !candidates.has(personId)) {
                candidates.set(personId, childId);
            }
        }
    }

    return candidates;
}

function parentCandidatesFor(state, viewerId) {

    const candidates = new Map();

    const ignoredChildren = new Set(
        viewOf(state, viewerId).ignoredChildren
    );

    // Find spouses of the logged-in user
    const spouses = state.relationships
        .filter(r =>
            r.type === "spouse" &&
            (r.a === viewerId || r.b === viewerId)
        )
        .map(r =>
            r.a === viewerId ? r.b : r.a
        );

    for (const spouseId of spouses) {

        // Find spouse's children
        const children = state.relationships
            .filter(r =>
                r.type === "parent" &&
                r.a === spouseId
            )
            .map(r => r.b);

        for (const childId of children) {

            if (childId === viewerId) continue;

            const child = state.persons[childId];

            if (!child || !isUserId(childId)) continue;

            if (ignoredChildren.has(childId)) continue;

            if (!["M", "F"].includes(child.gender)) continue;

            // Check existing direct parent connection
            const parentExists = state.relationships.some(r =>
                r.type === "parent" &&
                r.a === viewerId &&
                r.b === childId
            );

            if (parentExists) continue;
            if (validateRelationship(state, makeRelationship("parent", viewerId, childId))) continue;
            if (hasPendingPair(state, viewerId, childId)) continue;

            // Check pending confirmation requests
            const pendingRequest = state.requests.some(r =>
                isLive(r) &&
                (
                    (
                        RELATIONS[r.relation]?.kind === "child" &&
                        r.subjectId === viewerId &&
                        r.toId === childId
                    ) ||
                    (
                        RELATIONS[r.relation]?.kind === "parent" &&
                        r.subjectId === childId &&
                        r.toId === viewerId
                    )
                )
            );

            if (pendingRequest) continue;

            if (!candidates.has(childId)) {
                candidates.set(childId, spouseId);
            }
        }
    }

    return candidates;
}

function suggestionsFor(state, viewerId, relationships = null) {

    const candidates = candidatesFor(state, viewerId);

    const spouseCandidates = spouseCandidatesFor(
        state,
        viewerId
    );

    const calculated = new Map(
        (relationships || getUserRelationships(state, viewerId))
            .map(r => [r.id, r])
    );

    const suggestions = new Map();

    // Existing relationship suggestions
    for (const [personId, viaId] of candidates) {

        const r = calculated.get(personId);

        suggestions.set(personId, {
            personId,
            personName: state.persons[personId].name,
            viaId,
            viaName: state.persons[viaId]?.name || "",
            relation: r?.label || null,
            depth: r?.depth ?? null,
            path: r?.path || [],
            steps: r?.steps || [],
            suggestionType: "person"
        });
    }

    // Possible spouse suggestions
    for (const [personId, childId] of spouseCandidates) {

        const person = state.persons[personId];

        const relation =
            person.gender === "M" ? "husband" :
            person.gender === "F" ? "wife" :
            "spouse";

        const r = calculated.get(personId);

        suggestions.set(personId, {
            personId,
            personName: person.name,
            viaId: childId,
            viaName: state.persons[childId]?.name || "",
            relation,
            depth: r?.depth ?? 2,
            path: r?.path || [],
            steps: r?.steps || [],
            suggestionType: "spouse"
        });
    }

    // Possible parent-child suggestions
const parentCandidates = parentCandidatesFor(
    state,
    viewerId
);

for (const [personId, spouseId] of parentCandidates) {

    const person = state.persons[personId];
    const r = calculated.get(personId);

    const relation =
        person.gender === "M" ? "son" : "daughter";

    suggestions.set(personId, {
        personId,
        personName: person.name,
        viaId: spouseId,
        viaName: state.persons[spouseId]?.name || "",
        relation,
        depth: r?.depth ?? 2,
        path: r?.path || [],
        steps: r?.steps || [],
        suggestionType: "child"
    });
}

    return [...suggestions.values()];
}
// A NEW relationship is new information: anyone who had pressed Ignore on these people
// gets the suggestion again (otherwise an old Ignore hides them forever).
function clearIgnored(state, ids) {
  for (const v of Object.values(state.views || {})) {
    if (Array.isArray(v.ignored)) v.ignored = v.ignored.filter(id => !ids.includes(id));
  }
}

async function respondSuggestion({
    viewerId,
    personId,
    accept,
    suggestionType = "person"
}) {

    // Handle spouse suggestions
    if (suggestionType === "spouse") {

        const state = await readState();

        const candidates = spouseCandidatesFor(
            state,
            viewerId
        );

        if (!candidates.has(personId)) {
            return {
                ok: false,
                error: "This spouse suggestion is no longer available"
            };
        }

        // Ignore spouse suggestion
        if (!accept) {

            return await commit(s => {

                const view = viewOf(s, viewerId);

                view.ignoredSpouses = [
                    ...new Set([
                        ...view.ignoredSpouses,
                        personId
                    ])
                ];

                saveView(s, viewerId, view);

                return null;
            });
        }

        // Accept spouse suggestion
        const person = state.persons[personId];

        const relation =
            person.gender === "M" ? "Husband" :
            person.gender === "F" ? "Wife" :
            "Spouse";

        // Reuse existing request system
        return await createRequest({
            fromId: viewerId,
            subjectId: viewerId,
            toId: personId,
            toEmail: person.email,
            toName: person.name,
            relation
        });
    }

    
    // Handle parent-child suggestions
if (suggestionType === "child") {

    const state = await readState();

    const candidates = parentCandidatesFor(
        state,
        viewerId
    );

    if (!candidates.has(personId)) {
        return {
            ok: false,
            error: "This child suggestion is no longer available"
        };
    }

    // Reject child suggestion
    if (!accept) {

        return await commit(s => {

            const view = viewOf(s, viewerId);

            view.ignoredChildren = [
                ...new Set([
                    ...view.ignoredChildren,
                    personId
                ])
            ];

            saveView(s, viewerId, view);

            return null;
        });
    }

    // Accept child suggestion
    const person = state.persons[personId];

    const relation =
        person.gender === "M" ? "Son" : "Daughter";

    // Send confirmation request
    return await createRequest({
        fromId: viewerId,
        subjectId: viewerId,
        toId: personId,
        toEmail: person.email,
        toName: person.name,
        relation
    });
}
    // Reject unknown suggestion types
    if (suggestionType !== "person") {
        return {
            ok: false,
            error: "Invalid suggestion type"
        };
    }

    // Existing normal suggestion logic
    return await commit(s => {

        if (!candidatesFor(s, viewerId).has(personId)) {
            return "This suggestion is no longer available";
        }

        const view = viewOf(s, viewerId);

        if (accept) {

            view.accepted = [
                ...new Set([
                    ...view.accepted,
                    personId
                ])
            ];

        } else {

            view.ignored = [
                ...new Set([
                    ...view.ignored,
                    personId
                ])
            ];
        }

        saveView(s, viewerId, view);

        return null;
    });
}

function findByName(state, name) {
  const target = normName(name);
  return Object.values(state.persons).find(p => normName(p.name) === target);
}
function findAllByEmail(state, email) {
  const target = normEmail(email);
  return Object.values(state.persons).filter(p => isUserId(p.id) && normEmail(p.email) === target);
}
function findByEmail(state, email) {
  const target = normEmail(email);
  return Object.values(state.persons).find(p => isUserId(p.id) && normEmail(p.email) === target);
}

// Real database check: does this email belong to a registered account (has a password)?
async function accountFor(email) {
  try {
    const row = await db.findAccount(normEmail(email));
    return row && row.password_hash ? row : null;
  } catch (err) {
    console.error('Account lookup failed:', err.message);
    return null;
  }
}
function isLive(r) { return r.status === 'pending' && (!r.expiresAt || r.expiresAt > Date.now()); }
function publicSnapshot(state) {
  return {
    version: state.version,
    persons: Object.values(state.persons).map(p => ({ id: p.id, name: p.name, gender: p.gender || null, email: p.email || null })),
    relationships: state.relationships,
    // Never expose invitation tokens in a broadcast snapshot.
    requests: state.requests.map(({ token, ...r }) => ({ ...r })),
  };
}
async function getSnapshot() { return publicSnapshot(await readState()); }

// What ONE user may see: their connected family, plus the people on requests
// they sent or received. Other families are never sent to the browser.
function snapshotFor(state, viewerId, viewerEmail) {
  const family = connectedTo(state, viewerId);
  const email = normEmail(viewerEmail || state.persons[viewerId]?.email);
  const requests = state.requests.filter(r =>
    r.fromId === viewerId || r.toId === viewerId || r.subjectId === viewerId ||
    (email && !r.toId && normEmail(r.toEmail) === email));
  const ids = new Set(family);
  for (const r of requests) [r.fromId, r.subjectId, r.toId].forEach(id => id && ids.add(id));
  return {
    version: state.version,
    persons: [...ids].filter(id => state.persons[id]).map(id => {
      const p = state.persons[id];
      return { id: p.id, name: p.name, gender: p.gender || null, email: p.email || null };
    }),
    relationships: state.relationships.filter(r => family.has(r.a) && family.has(r.b)),
    // Never expose invitation tokens.
    requests: requests.map(({ token, ...r }) => ({ ...r })),
  };
}
async function getSnapshotFor(username, email) {
  return snapshotFor(await readState(), userId(username), email);
}
// Send every connected user their OWN scoped snapshot (one database read for all).
async function broadcastTree(io) {
  const state = await readState();
  const sockets = await io.fetchSockets();
  const byUser = new Map();
  for (const s of sockets) {
    const username = s.data?.username || s.username;
    if (!username) continue;
    const id = userId(username);
    if (!byUser.has(id)) byUser.set(id, {
      snapshot: snapshotFor(state, id, s.data?.email || s.email),
      contacts: chatContactsOf(state, id),
    });
    const { snapshot, contacts } = byUser.get(id);
    if (s.data) s.data.chatContacts = contacts;
    s.emit('tree:state', snapshot);
    s.emit('chat:contacts', contacts);
  }
}

// Turns "recipient is the subject's <relation>" into a stored relationship row.
// Used by createRequest, respondToRequest and respondByToken.
function relationFor(subjectId, recipientId, relation) {
  const spec = RELATIONS[relation];
  if (!spec) return null;
  if (spec.kind === 'parent') return makeRelationship('parent', recipientId, subjectId);
  if (spec.kind === 'child') return makeRelationship('parent', subjectId, recipientId);
  return makeRelationship(spec.kind, subjectId, recipientId);
}

// One direct relationship per unordered pair of people.
// Checks a NEW relationship against CONFIRMED relationships only.
// Guessed/inferred relationships never block a confirmation.
function validateRelationship(state, newRel) {

  // STEP 1: one direct relationship per pair
  const existing = state.relationships.filter(r =>
    (r.a === newRel.a && r.b === newRel.b) ||
    (r.a === newRel.b && r.b === newRel.a)
  );
  if (existing.some(r => r.id !== newRel.id)) {
    return "Relationship conflict: These members already have a different direct relationship";
  }
  if (existing.length > 0) return "This relationship already exists";

  // STEP 2: hard conflicts with confirmed relationships
  const graph = buildRelationshipGraph(state);
  const name = id => state.persons[id]?.name || "This person";
  const conflict = (a, b) => {
    const d = graph.describe(a, b);
    return `Relationship conflict: ${name(b)} is already ${name(a)}'s ${d ? d.label : "relative"}. Cannot add a conflicting relationship.`;
  };

  if (newRel.type === "parent") {
    const parent = newRel.a, child = newRel.b;
    if (graph.ancestorsOf(parent).has(child)) return conflict(parent, child);   // would create a loop
    if (graph.descendantsOf(parent).has(child)) return conflict(parent, child); // already a grandchild etc.
    if (graph.siblingsOf(child).has(parent)) return conflict(child, parent);
    const parents = graph.parentsOf(child);
    if (parents.length >= 2) return `${name(child)} already has two confirmed parents`;
    const g = graph.gender(parent);
    if (g && parents.some(p => graph.gender(p) === g)) {
      return `${name(child)} already has a confirmed ${g === "M" ? "father" : "mother"}`;
    }
  }

  if (newRel.type === "spouse" || newRel.type === "sibling") {
    const { a, b } = newRel;
    if (graph.ancestorsOf(a).has(b) || graph.descendantsOf(a).has(b)) return conflict(a, b);
    if (newRel.type === "spouse" && graph.siblingsOf(a).has(b)) return conflict(a, b);
  }

  return null;
}
function hasPendingPair(state, a, b) {
  return state.requests.some(r => isLive(r) &&
    ((r.subjectId === a && r.toId === b) ||
     (r.subjectId === b && r.toId === a)));
}

async function createRequest({ fromId, subjectId, toId, toEmail, toName, relation }) {
  if (!RELATIONS[relation]) return { ok: false, error: 'Unknown relationship' };
  if (!fromId || fromId === toId) return { ok: false, error: 'Invalid people' };
  subjectId = subjectId || fromId;
  if (subjectId === toId) return { ok: false, error: 'A person cannot be related to themselves' };
  const email = normEmail(toEmail);
  if (!toId && !isEmail(email)) return { ok: false, error: 'Please enter a valid email address' };
  let created = null;
  const result = await commit(s => {
    const sender = s.persons[fromId]; const subject = s.persons[subjectId];
    if (!sender || !subject || !isUserId(fromId)) return 'Your account or selected family member was not found';
    if (!connectedTo(s, fromId).has(subjectId)) return 'You can only create requests for your own connected family';
    // Resolve by account ID OR email. This is the key fix for registered users entered by email.
    // If several accounts share this email, do NOT guess: the person who really accepts is linked later.
    const byEmail = email ? findAllByEmail(s, email) : [];
    const recipient = toId ? s.persons[toId] : (byEmail.length === 1 ? byEmail[0] : null);
    if (toId && (!recipient || !isUserId(recipient.id))) return 'Recipient account not found';
    const recipientEmail = normEmail(recipient?.email || email);
    if (!isEmail(recipientEmail)) return 'The recipient account does not have a valid email address';
    if (recipient && recipient.id === fromId) return "You can't send a request to yourself";
    if (recipient && recipient.id === subjectId) return 'A person cannot be related to themselves';
    const duplicate = s.requests.some(r => isLive(r) && r.fromId === fromId && r.subjectId === subjectId && r.relation === relation && (recipient ? r.toId === recipient.id : normEmail(r.toEmail) === recipientEmail));
    if (duplicate) return 'A request to this person is already pending';
    const spec = RELATIONS[relation];
    if (recipient && spec.gender && recipient.gender && recipient.gender !== spec.gender) return `${recipient.name} cannot be selected as ${relation} because their profile gender does not match`;
    if (recipient) {
      const link = relationFor(subjectId, recipient.id, relation);
      const conflict = validateRelationship(s, link);
      if (conflict) return conflict;
      if (hasPendingPair(s, subjectId, recipient.id))
        return 'A relationship request between these members is already pending';
    }
    const name = recipient?.name || cleanName(toName);
    if (!recipient && !name) return "Please enter the recipient's name too";
    created = {
      id: `req_${crypto.randomUUID()}`, token: crypto.randomBytes(32).toString('hex'),
      fromId, subjectId, toId: recipient?.id || null, toEmail: recipientEmail,
      toName: name, relation, status: 'pending', createdAt: Date.now(), expiresAt: Date.now() + REQUEST_TTL_MS,
    };
    s.requests.push(created);
    return null;
  });
  return result.ok ? { ok: true, request: created } : result;
}

async function addRelative({ requesterId, ownerId, relation, name }) {
  const clean = cleanName(name); const spec = RELATIONS[relation];
  if (!spec) return { ok: false, error: 'Unknown relationship' };
  if (!clean) return { ok: false, error: 'Please enter a name' };
  let person = null;
  const result = await commit(s => {
    if (!s.persons[requesterId] || !s.persons[ownerId]) return 'Person no longer exists';
    if (!connectedTo(s, requesterId).has(ownerId)) return 'You can only add relatives to your connected family';
    const family = connectedTo(s, requesterId);
    if (Object.values(s.persons).some(p => family.has(p.id) && normName(p.name) === normName(clean))) return 'A person with this name already exists in your family';
    const id = makePersonId(); person = { id, name: clean, gender: spec.gender || null };
    s.persons[id] = person;
    const rel = spec.kind === 'parent' ? makeRelationship('parent', id, ownerId) : spec.kind === 'child' ? makeRelationship('parent', ownerId, id) : makeRelationship(spec.kind, ownerId, id);
    s.relationships.push(rel); return null;
  });
  return result.ok ? { ok: true, person } : result;
}

function resetDisconnectedSuggestions(state) {
    for (const viewerId of Object.keys(state.views || {})) {

        const connected = connectedTo(state, viewerId);
        const view = viewOf(state, viewerId);

        view.accepted = view.accepted.filter(
            id => connected.has(id)
        );

        view.ignored = view.ignored.filter(
            id => connected.has(id)
        );

        saveView(state, viewerId, view);
    }
}
async function removeRelation({ ownerId, personId }) {

    if (!personId || personId === ownerId) {
        return {
            ok: false,
            error: "Invalid person"
        };
    }

    return await commit(s => {

        if (!s.persons[ownerId] || !s.persons[personId]) {
            return "Person not found";
        }

        if (!visibleFor(s, ownerId).has(personId)) {
            return "This person is not in your family tree";
        }

        // Remove direct relationship
        s.relationships = s.relationships.filter(r =>
            !(
                (r.a === ownerId && r.b === personId) ||
                (r.b === ownerId && r.a === personId)
            )
        );

        // Clear previous suggestion decision
        const view = viewOf(s, ownerId);

        view.accepted = view.accepted.filter(
            id => id !== personId
        );

        view.ignored = view.ignored.filter(
            id => id !== personId
        );

        saveView(s, ownerId, view);

        // Remove disconnected placeholder
        if (
            !isUserId(personId) &&
            !s.relationships.some(
                r => r.a === personId || r.b === personId
            )
        ) {
            delete s.persons[personId];
        }

        // Reset stale decisions for disconnected relatives
        resetDisconnectedSuggestions(s);

        console.log("Relationship removed:", {
            ownerId,
            personId
        });

        return null;
    });
}
async function syncMembers(members = []) {
  return await commit(s => {
    for (const member of members) {
      const name = cleanName(member.name); const email = normEmail(member.email);
      if (!name || !isEmail(email)) continue;
      const id = userId(name); const old = s.persons[id];
      // Someone accepted an invitation by email BEFORE having an account: a placeholder person
      // was created for them. Merge it into this real account now.
      const ph = Object.values(s.persons).find(p => !isUserId(p.id) && p.pendingEmail && normEmail(p.pendingEmail) === email);
      s.persons[id] = { ...(old || {}), id, name, email, gender: member.gender || old?.gender || ph?.gender || null };
      if (ph) {
        const swap = x => (x === ph.id ? id : x);
        const seen = new Set();
        s.relationships = s.relationships
          .map(rel => (rel.a === ph.id || rel.b === ph.id) ? makeRelationship(rel.type, swap(rel.a), swap(rel.b)) : rel)
          .filter(rel => rel.a !== rel.b && !seen.has(rel.id) && seen.add(rel.id));
        for (const r of s.requests) { r.fromId = swap(r.fromId); r.subjectId = swap(r.subjectId); if (r.toId) r.toId = swap(r.toId); if (r.toPersonId) r.toPersonId = swap(r.toPersonId); }
        delete s.persons[ph.id];
      }
      // Bind pending email invitations to the account after registration.
      for (const request of s.requests) {
        if (isLive(request) && !request.toId && normEmail(request.toEmail) === email) request.toId = id;
      }
    }
    return null;
  });
}
async function removeMembers(names = []) {
  const targets = new Set(names.map(normName));
  return await commit(s => {
    const ids = Object.values(s.persons).filter(p => isUserId(p.id) && targets.has(normName(p.name))).map(p => p.id);
    ids.forEach(id => delete s.persons[id]); const removed = new Set(ids);
    s.relationships = s.relationships.filter(r => !removed.has(r.a) && !removed.has(r.b));
    s.requests = s.requests.filter(r => !removed.has(r.fromId) && !removed.has(r.toId) && !removed.has(r.subjectId));
    return null;
  });
}
async function getConnectedNames(username) {
  const s = await readState(); const id = userId(username); if (!s.persons[id]) return [];
  return [...connectedTo(s, id)].map(pid => s.persons[pid]).filter(Boolean).map(p => p.name);
}

async function deliverInvitation(request, senderEmail) {
  const s = await readState(); const sender = s.persons[request.fromId]; const subject = s.persons[request.subjectId];
  const link = `${FRONTEND_URL}/?token=${encodeURIComponent(request.token)}`;
  return sendRequestEmail({ to: request.toEmail, toName: request.toName, fromName: sender?.name || 'A CmyRoots member', fromEmail: senderEmail || sender?.email || '', subjectName: subject?.name || null, relation: request.relation, link, isRegistered: Boolean(await accountFor(request.toEmail)) });
}

// Create a relationship request, email the invitation and refresh everyone's tree.
// Used by the tree page (socket) AND the AI assistant, so both follow exactly the same rules.
async function sendRelationshipRequest({ io, fromId, senderEmail, subjectId, toId, toEmail, toName, relation }) {
  const result = await createRequest({ fromId, subjectId: subjectId || fromId, toId, toEmail, toName, relation });
  if (!result.ok) return result;
  try {
    await deliverInvitation(result.request, senderEmail);
    if (io) await broadcastTree(io);
    // If the recipient is currently connected, notify their dashboard too.
    if (io && result.request.toId) {
      const recipient = (await readState()).persons[result.request.toId];
      if (recipient) io.to(`user:${recipient.name}`).emit('tree:request', { ...result.request, token: undefined });
    }
    return { ok: true, request: result.request };
  } catch (err) {
    console.error('Invitation email failed:', err);
    await commit(s => { const r = s.requests.find(x => x.id === result.request.id); if (r && r.status === 'pending') r.status = 'email_failed'; return null; });
    if (io) await broadcastTree(io);
    return { ok: false, error: 'Request could not be emailed. Check SMTP settings and try again.' };
  }
}

function registerTreeHandlers(io, socket) {
  const fromId = userId(socket.username);
  const on = (event, handler) => socket.on(event, async (...args) => {
    try { await handler(...args); }
    catch (error) {
      console.error(event, error);
      const ack = args[args.length - 1];
      if (typeof ack === 'function') ack({ ok: false, error: 'Family tree operation failed' });
    }
  });
    on('tree:get', async ack => { if (typeof ack === 'function') ack(await getSnapshotFor(socket.username, socket.email)); });
  on('tree:addRelative', async (payload = {}, ack) => {
    const result = await addRelative({ requesterId: fromId, ownerId: payload.personId, relation: payload.relation, name: payload.name });
    if (result.ok) await broadcastTree(io);
    if (typeof ack === 'function') ack(result.ok ? { ok: true, person: result.person } : result);
  });
  on('tree:sendRequest', async (payload = {}, ack) => {
    const result = await sendRelationshipRequest({
      io, fromId, senderEmail: socket.email,
      subjectId: payload.subjectId, toId: payload.toId, toEmail: payload.toEmail,
      toName: payload.toName, relation: payload.relation,
    });
    if (typeof ack === 'function') ack(result.ok ? { ok: true, request: { id: result.request.id, status: 'pending' } } : result);
  });
  on('tree:respondRequest', async (payload = {}, ack) => {
    const result = await respondToRequest({ requestId: payload.requestId, recipientId: fromId, accept: Boolean(payload.accept) });
    if (result.ok) await broadcastTree(io);
    if (typeof ack === 'function') ack(result);
  });
  on('tree:cancelRequest', async (payload = {}, ack) => {
    const result = await commit(s => {
      const r = s.requests.find(x => x.id === payload.requestId && x.fromId === fromId && isLive(x));
      if (!r) return 'Pending request not found'; r.status = 'cancelled'; r.respondedAt = Date.now(); return null;
    });
    if (result.ok) await broadcastTree(io);
    if (typeof ack === 'function') ack(result.ok ? { ok: true } : result);
  });
 on('tree:getSuggestions', async (ack) => {

    if (typeof ack !== 'function') return;

    try {
        const state = await readState();

        const visible = [...visibleFor(state, fromId)];

        // Calculate relationships using our graph engine
      const relationships = getUserRelationships(
    state,
    fromId
);

        // Generate relationship labels
      const labels = Object.fromEntries(
    relationships.map(r => [r.id, r.label])
);

        // Reuse calculated relationships for suggestions
        const suggestions = suggestionsFor(
            state,
            fromId,
            relationships
        );

        console.log("\n========== SUGGESTION DEBUG ==========");

        console.log("Logged in user:", fromId);

        console.log("Visible members:", visible);

        console.log("User view:", viewOf(state, fromId));

        console.log("Candidates:", [
            ...candidatesFor(state, fromId)
        ]);

        console.log("Relationship labels:", labels);

        console.log("Suggestions:", suggestions);

        console.log("======================================");

        // Send data to frontend
       ack({
    visible,
    suggestions,
    labels
});

    } catch (error) {

        console.error("Suggestion error:", error);

        ack({
            error: error.message
        });
    }
});
 on("tree:respondSuggestion", async (payload = {}, ack) => {

    if (typeof payload.accept !== "boolean") {

        if (typeof ack === "function") {
            ack({
                ok: false,
                error: "Invalid suggestion response"
            });
        }

        return;
    }

    const result = await respondSuggestion({
        viewerId: fromId,
        personId: payload.personId,
        accept: payload.accept,
        suggestionType: payload.suggestionType || "person"
    });

    if (result.ok) {

        await broadcastTree(io);

        console.log("Suggestion response:", {
            viewerId: fromId,
            personId: payload.personId,
            suggestionType: payload.suggestionType,
            accept: payload.accept
        });

        if (result.request) {
            console.log("Relationship request created:", {
                id: result.request.id,
                fromId: result.request.fromId,
                toId: result.request.toId,
                relation: result.request.relation,
                status: result.request.status
            });
        }
    }

    if (typeof ack === "function") {
        ack(result.ok ? {
            ok: true,
            pending: Boolean(result.request)
        } : result);
    }
});
  on('tree:removeRelation', async (payload = {}, ack) => {
    const result = await removeRelation({ ownerId: fromId, personId: payload.personId });
    if (result.ok) await broadcastTree(io);
    if (typeof ack === 'function') ack(result.ok ? { ok: true } : result);
  });
}
async function respondToRequest({ requestId, recipientId, email, accept }) {
  return await commit(s => {
    const r = s.requests.find(x => x.id === requestId && isLive(x));
    if (!r) return 'Invitation not found or expired';
    // The account that is logged in and answering IS the recipient (never a stale account with the same email).
    const answering = s.persons[recipientId];
    const recipient = answering && normEmail(answering.email) === normEmail(r.toEmail) ? answering
      : (r.toId ? s.persons[r.toId] : findByEmail(s, email || ''));
    if (!recipient || (recipient.id !== recipientId && normEmail(recipient.email) !== normEmail(email))) return 'This invitation belongs to another email address';
    if (!accept) { r.status = 'rejected'; r.respondedAt = Date.now(); return null; }
    if (recipient.id === r.subjectId) return 'A person cannot be related to themselves';
    r.toId = recipient.id;
    const subject = s.persons[r.subjectId];
    if (!subject) return 'The family member who sent this invitation no longer exists';
    const spec = RELATIONS[r.relation]; if (!spec) return 'Unknown relationship';
    if (spec.gender && recipient.gender && recipient.gender !== spec.gender) return `Your profile gender does not match the requested ${r.relation} relationship`;
    const rel = relationFor(r.subjectId, recipient.id, r.relation);
    const conflict = validateRelationship(s, rel);
    if (conflict) return conflict;
    s.relationships.push(rel); clearIgnored(s, [rel.a, rel.b]); r.status = 'accepted'; r.respondedAt = Date.now(); return null;
  });
}
// Accept / reject straight from the emailed link. NO login needed for people who already
// have an account (the secret link only went to their email). Accepting REQUIRES an account.
async function respondByToken({ token, accept, recipientId }) {
  return await commit(s => {
    const r = s.requests.find(x => x.token === token && isLive(x));
    if (!r) return 'This invitation is invalid, already answered, or expired';
    if (!accept) { r.status = 'rejected'; r.respondedAt = Date.now(); return null; }
    const subject = s.persons[r.subjectId];
    if (!subject) return 'The family member who sent this invitation no longer exists';
    const spec = RELATIONS[r.relation]; if (!spec) return 'Unknown relationship';
    const recipient = (recipientId && s.persons[recipientId]) || (r.toId ? s.persons[r.toId] : findByEmail(s, r.toEmail));
    if (!recipient) return 'NO_ACCOUNT';
    if (recipient.id === r.subjectId) return 'A person cannot be related to themselves';
    if (spec.gender && recipient.gender && recipient.gender !== spec.gender) return `Your profile gender does not match the requested ${r.relation} relationship`;
    const rel = relationFor(r.subjectId, recipient.id, r.relation);
    r.toId = recipient.id; const hasAccount = true;
    const conflict = validateRelationship(s, rel);
    if (conflict) return conflict;
     s.relationships.push(rel);
    clearIgnored(s, [rel.a, rel.b]);
    r.status = 'accepted'; r.respondedAt = Date.now();
    return { hasAccount };
  });
}
function registerTreeRoutes(app, io, requireAuth) {
  const wrap = handler => async (req, res, next) => {
    try { await handler(req, res); } catch (error) { next(error); }
  };
  // PUBLIC preview (no login). The 64-char token is the secret, so only the person who
  // received the email can call it. Lets the login/signup screen explain what to do.
  app.get('/api/tree/invite/:token/info', wrap(async (req, res) => {
    const s = await readState(); const r = s.requests.find(x => x.token === req.params.token && isLive(x));
    if (!r) return res.status(404).json({ error: 'This invitation is invalid, already used, or expired' });
    const sender = s.persons[r.fromId]; const subject = s.persons[r.subjectId];
    return res.json({ invite: {
      fromName: sender?.name || 'A CmyRoots member',
      subjectName: subject && subject.id !== r.fromId ? subject.name : null,
      relation: r.relation, toEmail: r.toEmail, toName: r.toName || '',
      registered: Boolean(await accountFor(r.toEmail)),
    } });
  }));
  // PUBLIC accept / reject from the email link (no login or signup required).
  app.post('/api/tree/invite/:token/:action', wrap(async (req, res) => {
    const { token, action } = req.params;
    if (!['accept', 'reject'].includes(action)) return res.status(400).json({ error: 'Invalid invitation action' });
    const pending = (await readState()).requests.find(x => x.token === token && isLive(x));
    if (!pending) return res.status(404).json({ error: 'This invitation is invalid, already answered, or expired' });

    let acceptingId;
    if (action === 'accept') {
      // Check the database: is this email registered?
      const account = await accountFor(pending.toEmail);
      if (!account) {
        return res.status(409).json({
          code: 'NO_ACCOUNT',
          email: pending.toEmail,
          error: "You don't have an account in CmyRoots. Please create an account with this email, then accept the relation.",
        });
      }
      // make sure the account exists as a person in the tree before linking
      const synced = await syncMembers([{ name: account.username, email: account.email, gender: account.gender }]);
      if (!synced.ok) return res.status(500).json({ error: synced.error });
      acceptingId = userId(account.username);
    }

    const result = await respondByToken({ token, accept: action === 'accept', recipientId: acceptingId });
    if (!result.ok) {
      if (result.error === 'NO_ACCOUNT') return res.status(409).json({ code: 'NO_ACCOUNT', email: pending.toEmail, error: "You don't have an account in CmyRoots. Please create an account with this email, then accept the relation." });
      return res.status(400).json({ error: result.error });
    }
    await broadcastTree(io);
    return res.json({ ok: true, status: action === 'accept' ? 'accepted' : 'rejected', hasAccount: action === 'accept' });
  }));
  app.get('/api/tree/request/:token', requireAuth, wrap(async (req, res) => {
    const s = await readState(); const r = s.requests.find(x => x.token === req.params.token && isLive(x));
    if (!r) return res.status(404).json({ error: 'Invitation not found or expired' });
    if (normEmail(r.toEmail) !== normEmail(req.user.email)) return res.status(403).json({ error: 'This invitation was sent to a different email address' });
    const sender = s.persons[r.fromId]; const subject = s.persons[r.subjectId];
    return res.json({ request: { id: r.id, fromName: sender?.name || 'A CmyRoots member', subjectName: subject?.name || 'their family member', relation: r.relation, toName: r.toName, status: r.status } });
  }));
  app.post('/api/tree/request/:token/:action', requireAuth, wrap(async (req, res) => {
    const { token, action } = req.params;
    if (!['accept', 'reject'].includes(action)) return res.status(400).json({ error: 'Invalid invitation action' });
    const s = await readState(); const found = s.requests.find(x => x.token === token && isLive(x));
    if (!found) return res.status(404).json({ error: 'Invitation not found or expired' });
    if (normEmail(found.toEmail) !== normEmail(req.user.email)) return res.status(403).json({ error: 'This invitation was sent to a different email address' });
    const result = await respondToRequest({ requestId: found.id, recipientId: userId(req.username), email: req.user.email, accept: action === 'accept' });
    if (!result.ok) return res.status(400).json({ error: result.error });
    await broadcastTree(io);
    return res.json({ ok: true, status: action === 'accept' ? 'accepted' : 'rejected' });
  }));
}

module.exports = { 
    registerTreeHandlers, 
    registerTreeRoutes, 
    syncMembers, 
    getSnapshot, 
    getSnapshotFor,
    broadcastTree,
    removeMembers, 
    getConnectedNames,
    suggestionsFor,
    visibleFor,
    connectedTo,
    chatContactsOf,
    getChatContacts,
    userId,
    sendRelationshipRequest
};