// server/relationshipService.js
// Relationship labels for the tree, suggestions and AI assistant.
//
// TWO engines, each used for what it is good at:
//
//  1. ConfirmedGraph (relationships/confirmedGraph.js)
//     Uses ONLY stored relationships. Decides what is CONFIRMED, gives the real
//     path through real people, and is the only engine used for conflict checks.
//
//  2. FamilyTree (familyRelations.js, the original engine)
//     Gives the EXACT relation name people expect ("mother", "grandfather",
//     "co-brother"), even when it has to assume a link (father's wife = mother).
//
// Every relation returned here has:
//   label      exact relation name (from FamilyTree, or ConfirmedGraph if FamilyTree has none)
//   confirmed  true  -> the label follows from stored relationships only
//              false -> the label relies on an assumption; confirm it to make it certain
//   chainLabel what the stored relationships alone say ("father's wife")
//   basis      "confirmed" | "derived" | "inferred"

const { ConfirmedGraph } = require("./relationships/confirmedGraph");
const { FamilyTree } = require("./familyRelations");

function buildRelationshipGraph(state) {
  const persons = {};
  for (const p of Object.values(state.persons || {})) {
    persons[p.id] = { id: p.id, name: p.name, gender: p.gender || null };
  }
  return new ConfirmedGraph(persons, state.relationships || []);
}

// The viewer's connected family only (keeps the old engine fast on big databases)
function componentOf(relationships, viewerId) {
  const adj = new Map();
  const add = (x, y) => { if (!adj.has(x)) adj.set(x, []); adj.get(x).push(y); };
  for (const r of relationships) { add(r.a, r.b); add(r.b, r.a); }
  const seen = new Set([viewerId]);
  const queue = [viewerId];
  for (let i = 0; i < queue.length; i++) {
    for (const next of adj.get(queue[i]) || []) {
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  return seen;
}

/**
 * Exact relation names from the original engine.
 * persons: { [id]: { id, name, gender } }, relationships: stored rows.
 * Returns Map(personId -> label). Never throws (returns an empty map on error).
 */
function exactLabelsFor(persons, relationships, viewerId) {
  try {
    if (!persons[viewerId]) return new Map();
    const family = componentOf(relationships, viewerId);
    const people = [...family]
      .filter((id) => persons[id])
      .map((id) => ({ id, name: persons[id].name, gender: persons[id].gender || undefined }));
    const connections = relationships
      .filter((r) => family.has(r.a) && family.has(r.b) && persons[r.a] && persons[r.b])
      .filter((r) => ["parent", "spouse", "sibling"].includes(r.type))
      .map((r) => ({
        fromId: r.type === "parent" ? r.b : r.a,
        relation: r.type,
        toId: r.type === "parent" ? r.a : r.b,
      }));

    const tree = FamilyTree.fromData(people, connections);
    const labels = new Map();
    for (const r of tree.relationsFor(viewerId)) {
      if (r.kind !== "none" && r.label && r.label !== "not related") labels.set(r.id, r.label);
    }
    return labels;
  } catch (error) {
    console.warn("Exact relation labels unavailable:", error.message);
    return new Map();
  }
}

// Compare labels ignoring wording-only differences ("aunt (by marriage)" = "aunt")
function sameRelation(a, b) {
  const norm = (l) => String(l || "")
    .toLowerCase()
    .replace(/\s*\(by marriage\)/g, "")
    .replace(/\b1st\b/g, "first").replace(/\b2nd\b/g, "second").replace(/\b3rd\b/g, "third")
    .trim();
  return norm(a) === norm(b);
}

// "father's wife" when you already have a different confirmed mother -> "stepmother"
// (this follows from confirmed data, so it counts as confirmed)
function stepParentLabel(r, g, viewerId) {
  if (r.steps.length !== 2 || r.steps[0].kind !== "parent" || r.steps[1].kind !== "spouse") return null;
  const target = r.steps[1].to;
  const tg = g.gender(target);
  if (!tg) return null;
  const hasOther = g.parentsOf(viewerId).some((p) => p !== target && g.gender(p) === tg);
  return hasOther ? `step${tg === "F" ? "mother" : "father"}` : null;
}

function getUserRelationships(state, viewerId, graph = null) {
  if (!state.persons || !state.persons[viewerId]) return [];
  const g = graph || buildRelationshipGraph(state);
  const exact = exactLabelsFor(g.persons, state.relationships || [], viewerId);

  return g.describeAll(viewerId).map((r) => {
    const strictLabel = stepParentLabel(r, g, viewerId) || r.label;
    const exactLabel = exact.get(r.id);
    const inferred = Boolean(exactLabel) && !sameRelation(exactLabel, strictLabel);

    return {
      ...r,
      // Same wording as the original engine whenever it has a name for this person
      label: exactLabel || strictLabel,
      chainLabel: r.label,
      confirmed: !inferred,
      basis: inferred ? "inferred" : r.basis,
      kind: inferred ? "inferred" : r.basis,
      steps: r.personPath.map((id, i) => ({
        id,
        name: g.name(id),
        label: i ? r.path[i - 1] : "You",
        relToYou: i === 0 ? "You" : i === r.personPath.length - 1 ? (exactLabel || strictLabel) : "",
        basis: i ? r.steps[i - 1].basis : "self",
      })),
    };
  });
}

module.exports = { buildRelationshipGraph, getUserRelationships, exactLabelsFor, sameRelation };