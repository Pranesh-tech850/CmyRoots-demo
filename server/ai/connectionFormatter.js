function createConnection(name, relation, path, persons) {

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

        if (i === 0) {

            explanation.push(
                `${nextPerson} is your ${relationship}.`
            );

        } else {

            explanation.push(
                `${nextPerson} is ${currentPerson}'s ${relationship}.`
            );
        }
    }

    return {
        name,
        relation,
        path: [...path],
        persons: [...persons],
        depth: path.length,
        explanation
    };
}


function formatConnections(intent, data) {

    if (!data || !data.found) {
        return [];
    }

    const connections = [];

    switch (intent) {

        case "FIND_RELATION":
        case "FIND_RELATION_BY_PATH":
        case "FIND_RELATION_BY_LABEL": {

            const seen = new Set();

            for (const person of data.matches || []) {

                if (seen.has(person.id)) {
                    continue;
                }

                const path = person.path || data.path;

                if (!Array.isArray(path)) {
                    continue;
                }

                const relation =
                    person.relation ||
                    data.relation ||
                    path.join("'s ");

                const connection = createConnection(
                    person.name,
                    relation,
                    path,
                    person.persons
                );

                if (connection) {

                    connections.push({
                        ...connection,
                        basis: "stored-relationship-traversal"
                    });

                    seen.add(person.id);
                }
            }

            break;
        }

        case "FIND_RELATIONSHIP":
        case "CONNECTION_PATH": {

            const connection = createConnection(
                data.name,
                data.relation,
                data.path,
                data.persons
            );

            if (connection) {

                connections.push({
                    ...connection,
                    basis: "calculated-relationship"
                });
            }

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