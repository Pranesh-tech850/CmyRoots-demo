// Access authorized family relationships
const { readState } = require("../familyTreeStore");
const { RELATIONSHIP_MAP } = require("./relationshipMap");

const {
    visibleFor,
    userId
} = require("../familyTree");

const {
    getUserRelationships
} = require("../relationshipService");


async function getFamilyContext(username) {

    if (typeof username !== "string" || !username.trim()) {
        throw new Error("Authenticated username is required");
    }

    // 1. Read actual PostgreSQL family data
    const state = await readState();

    // 2. Identify logged-in family member
    const viewerId = userId(username);

    if (!state.persons[viewerId]) {
        throw new Error("Family profile not found");
    }

    // 3. Get authorized family members
    const visibleIds = visibleFor(state, viewerId);

    // 4. Filter family members
    const persons = Object.fromEntries(
        Object.entries(state.persons)
            .filter(([id]) => visibleIds.has(id))
            .map(([id, person]) => [
                id,
                {
                    id,
                    name: person.name,
                    gender: person.gender
                }
            ])
    );

    // 5. Filter confirmed relationships
    const relationships = state.relationships.filter(
        relation =>
            persons[relation.a] &&
            persons[relation.b]
    );

    // 6. Return authorized family context
    return {
        viewerId,
        persons,
        relationships
    };
}


async function getFamilyMembers(username) {

    const context = await getFamilyContext(username);

    return Object.values(context.persons)
        .filter(person => person.id !== context.viewerId);
}


async function getFamilyCount(username) {

    const members = await getFamilyMembers(username);

    return members.length;
}

function getRelatedIds(context, personId, relation) {

    const result = new Set();

    const { persons, relationships } = context;

    const relationMap = {
        father:      { type: "parent", gender: "M" },
        mother:      { type: "parent", gender: "F" },
        parent:      { type: "parent" },

        son:         { type: "child", gender: "M" },
        daughter:    { type: "child", gender: "F" },
        child:       { type: "child" },

        brother:     { type: "sibling", gender: "M" },
        sister:      { type: "sibling", gender: "F" },
        sibling:     { type: "sibling" },

        husband:     { type: "spouse", gender: "M" },
        wife:        { type: "spouse", gender: "F" },
        spouse:      { type: "spouse" }
    };

    const spec = relationMap[relation];

    if (!spec) {
        throw new Error("Unsupported relation: " + relation);
    }

    for (const r of relationships) {

        let targetId = null;

        // Find parent
        if (
            spec.type === "parent" &&
            r.type === "parent" &&
            r.b === personId
        ) {
            targetId = r.a;
        }

        // Find child
        if (
            spec.type === "child" &&
            r.type === "parent" &&
            r.a === personId
        ) {
            targetId = r.b;
        }

        // Find spouse or sibling
        if (
            ["spouse", "sibling"].includes(spec.type) &&
            r.type === spec.type
        ) {
            if (r.a === personId) targetId = r.b;
            else if (r.b === personId) targetId = r.a;
        }

        const person = persons[targetId];

        if (!person || targetId === personId) continue;

        if (spec.gender && person.gender !== spec.gender) {
            continue;
        }

        result.add(targetId);
    }

    // Also identify siblings through confirmed shared parents
    if (spec.type === "sibling") {

        const parentIds = relationships
            .filter(r =>
                r.type === "parent" &&
                r.b === personId
            )
            .map(r => r.a);

        for (const r of relationships) {

            if (
                r.type !== "parent" ||
                !parentIds.includes(r.a) ||
                r.b === personId
            ) continue;

            const person = persons[r.b];

            if (
                person &&
                (!spec.gender || person.gender === spec.gender)
            ) {
                result.add(r.b);
            }
        }
    }

    return [...result];
}


async function findRelationByPath(username, path) {

    if (
        !Array.isArray(path) ||
        path.length === 0 ||
        path.length > 20
    ) {
        throw new Error("Invalid relationship path");
    }

    const context = await getFamilyContext(username);

    let current = [
        {
            id: context.viewerId,
            personPath: [context.viewerId]
        }
    ];

    for (const relation of path) {

        const next = [];

        for (const person of current) {

            const relatedIds = getRelatedIds(
                context,
                person.id,
                relation
            );

            for (const id of relatedIds) {

                next.push({
                    id,
                    personPath: [...person.personPath, id]
                });
            }
        }

        current = next;

        if (current.length === 0) {
            return {
                found: false,
                failedAt: relation,
                message: "Relationship not found in your visible family tree"
            };
        }

        if (current.length > 1000) {
            return {
                found: false,
                message: "Too many matching paths. Please be more specific."
            };
        }
    }

    return {
        found: true,
        depth: path.length,
        path,
        matches: current.map(person => ({
            id: person.id,
            name: context.persons[person.id].name,
            persons: person.personPath.map(
                id => context.persons[id].name
            )
        }))
    };
}


async function findFamilyMember(username, relation) {

    return findRelationByPath(username, [relation]);
}

async function findRelationship(username, personName) {

    if (typeof personName !== "string" || !personName.trim()) {
        throw new Error("Person name is required");
    }

    const context = await getFamilyContext(username);

    const targetName = personName.trim().toLowerCase();

    const matches = Object.values(context.persons)
        .filter(person =>
            person.id !== context.viewerId &&
            person.name.trim().toLowerCase() === targetName
        );

    if (matches.length === 0) {
        return {
            found: false,
            message: "Person not found in your visible family tree"
        };
    }

    if (matches.length > 1) {
        return {
            found: false,
            ambiguous: true,
            message: "Multiple people found with this name"
        };
    }

    const target = matches[0];

    const relationships = getUserRelationships(
        context,
        context.viewerId
    );

    const result = relationships.find(
        relation => relation.id === target.id
    );

    if (!result) {
        return {
            found: false,
            message: "Relationship could not be calculated"
        };
    }

    return {
        found: true,
        name: target.name,
        relation: result.label,
        depth: result.depth,
        path: result.path,
        persons: result.steps.map(step => step.name),
        steps: result.steps
    };
}


async function getConnectionPath(username, personName) {
    return findRelationship(username, personName);
}

async function findRelationByLabel(username, relation) {

    if (
        typeof relation !== "string" ||
        !Object.hasOwn(RELATIONSHIP_MAP, relation)
    ) {
        return {
            found: false,
            message: "Unsupported relationship"
        };
    }

    const paths = RELATIONSHIP_MAP[relation];
    const viewerId = userId(username);

    const uniqueMatches = new Map();

    for (const path of paths) {

        const result = await findRelationByPath(
            username,
            path
        );

        if (!result.found) {

            if (result.message ===
                "Too many matching paths. Please be more specific.") {
                return result;
            }

            continue;
        }

        for (const person of result.matches) {

            // Prevent matching the logged-in user
            if (person.id === viewerId) {
                continue;
            }

            // Prevent duplicate family members
            if (!uniqueMatches.has(person.id)) {

                uniqueMatches.set(person.id, {
                    ...person,
                    relation,
                    path,
                    depth: path.length
                });
            }
        }
    }

    const matches = [...uniqueMatches.values()];

    if (matches.length === 0) {

        return {
            found: false,
            relation,
            message: `No ${relation} found in your visible family tree.`
        };
    }

    return {
        found: true,
        relation,
        count: matches.length,
        matches
    };
}
module.exports = {
    getFamilyContext,
    getFamilyMembers,
    getFamilyCount,
    findFamilyMember,
    findRelationByPath,
    findRelationByLabel,
    findRelationship,
    getConnectionPath
};