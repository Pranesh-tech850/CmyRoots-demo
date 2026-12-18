// server/ai/connectionFormatter.js
// Turns lookup results into connection cards for the UI.
// Each card says whether it is "confirmed" (one stored relationship) or
// "derived" (calculated from confirmed relationships only).

function createConnection(name, relation, path, persons, { basis = "derived", stepBases = [], inYourTree = true, from = null } = {}) {
    // `from`: the name of the person the path starts at when it isn't the user
    // ("how is Nila related to Ajithkumar" starts at Ajithkumar)

    if (
        !Array.isArray(path) ||
        !Array.isArray(persons) ||
        path.length === 0 ||
        persons.length !== path.length + 1 ||
        !path.every(step => typeof step === "string") ||
        !persons.every(person => typeof person === "string")
    ) {
        return null;
    }

    const explanation = [];

    for (let i = 0; i < path.length; i++) {

        const currentPerson = persons[i];
        const nextPerson = persons[i + 1];
        const relationship = path[i];
        const viaParent = stepBases[i] === "derived"
            ? " (they share a confirmed parent)"
            : stepBases[i] === "likely"
                ? " (likely, through your sibling, not confirmed yet)"
                : "";

        explanation.push(
            i === 0
                ? `${nextPerson} is ${from ? `${from}'s` : "your"} ${relationship}${viaParent}.`
                : `${nextPerson} is ${currentPerson}'s ${relationship}${viaParent}.`
        );
    }

    return {
        name,
        relation,
        path: [...path],
        persons: [...persons],
        depth: path.length,
        explanation,
        basis,
        inYourTree,
        startLabel: from ? "" : "You",
        title: from ? `${name} is ${from}'s ${relation}` : relation
    };
}

function formatConnections(intent, data) {

    if (!data || !data.found) {
        return [];
    }

    const connections = [];

    switch (intent) {

        case "SUGGESTIONS":
        case "FIND_RELATION":
        case "FIND_RELATION_BY_PATH":
        case "FIND_RELATION_BY_LABEL": {

            const seen = new Set();

            for (const person of data.matches || []) {

                if (seen.has(person.id)) continue;

                const path = person.path || data.path;
                if (!Array.isArray(path)) continue;

                const relation =
                    person.relation ||
                    data.relation ||
                    path.join("'s ");

                const connection = createConnection(
                    person.name,
                    relation,
                    path,
                    person.persons,
                    {
                        basis: person.basis,
                        stepBases: person.stepBases,
                        inYourTree: person.inYourTree !== false
                    }
                );

                if (connection) {
                    connections.push(connection);
                    seen.add(person.id);
                }
            }

            break;
        }

        case "RELATION_BETWEEN": {

            const connection = createConnection(
                data.name,
                data.relation,
                data.path,
                data.persons,
                {
                    basis: data.basis,
                    stepBases: data.stepBases,
                    inYourTree: true,
                    from: data.otherIsViewer ? null : data.otherName
                }
            );

            if (connection) connections.push(connection);

            break;
        }

        case "SUGGESTION_DETAIL":
        case "FIND_RELATIONSHIP":
        case "CONNECTION_PATH": {

            const connection = createConnection(
                data.name,
                data.relation,
                data.path,
                data.persons,
                {
                    basis: data.basis,
                    stepBases: data.stepBases,
                    inYourTree: data.inYourTree !== false
                }
            );

            if (connection) connections.push(connection);

            break;
        }

        default:
            break;
    }

    return connections;
}

module.exports = {
    createConnection,
    formatConnections
};