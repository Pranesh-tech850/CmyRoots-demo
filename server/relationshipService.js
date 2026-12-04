const { FamilyTree } = require('./familyRelations');

function buildRelationshipGraph(state) {
  const people = Object.values(state.persons).map(p => ({
    id: p.id, name: p.name, gender: p.gender || undefined,
  }));
  const connections = state.relationships
    .filter(r => state.persons[r.a] && state.persons[r.b] && ['parent', 'spouse', 'sibling'].includes(r.type))
    .map(r => ({ fromId: r.type === 'parent' ? r.b : r.a,
      relation: r.type, toId: r.type === 'parent' ? r.a : r.b }));
  return FamilyTree.fromData(people, connections);
}

function getUserRelationships(state, viewerId) {
  if (!state.persons[viewerId]) return [];
  const tree = buildRelationshipGraph(state);
  if (tree.conflicts.length) console.warn('Relationship graph conflicts:', tree.conflicts.length);
  return tree.relationsFor(viewerId).filter(r => r.kind !== 'none' && r.path?.length).map(r => ({
    ...r, depth: r.path.length,
    steps: r.personPath.map((id, i) => ({ id,
      name: tree.people.get(id)?.name || 'Unknown',
      label: i ? r.path[i - 1] : 'You',
      relToYou: i === 0 ? 'You' : i === r.personPath.length - 1 ? r.label : '',
    })),
  }));
}

module.exports = { buildRelationshipGraph, getUserRelationships };