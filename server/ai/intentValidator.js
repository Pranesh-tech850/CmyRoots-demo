const { RELATIONSHIP_MAP } = require("./relationshipMap");

const ALLOWED_RELATIONS = new Set([
    "father",
    "mother",
    "parent",
    "brother",
    "sister",
    "sibling",
    "son",
    "daughter",
    "child",
    "husband",
    "wife",
    "spouse"
]);

function isValidPath(path) {
    return (
        Array.isArray(path) &&
        path.length > 0 &&
        path.length <= 20 &&
        path.every(step => ALLOWED_RELATIONS.has(step))
    );
}

function validateIntent(data) {

    const unknown = { intent: "UNKNOWN" };

    if (!data || typeof data !== "object") {
        return unknown;
    }

    switch (data.intent) {

        // Direct relationship
        case "FIND_RELATION":

            if (!ALLOWED_RELATIONS.has(data.relation)) {
                return unknown;
            }

            return {
                intent: data.intent,
                relation: data.relation
            };

        // Extended relationship
        case "FIND_RELATION_BY_LABEL": {

            if (
                typeof data.relation !== "string" ||
                !Object.hasOwn(RELATIONSHIP_MAP, data.relation)
            ) {
                return unknown;
            }

            const paths = RELATIONSHIP_MAP[data.relation];

            if (
                !Array.isArray(paths) ||
                paths.length === 0 ||
                !paths.every(isValidPath)
            ) {
                return unknown;
            }

            return {
                intent: data.intent,
                relation: data.relation,
                paths: paths.map(path => [...path])
            };
        }

        // Dynamic relationship chain
        case "FIND_RELATION_BY_PATH":

            if (!isValidPath(data.path)) {
                return unknown;
            }

            return {
                intent: data.intent,
                path: [...data.path]
            };

        // Named relationship and connection path
        case "FIND_RELATIONSHIP":
        case "CONNECTION_PATH":

            if (
                typeof data.personName !== "string" ||
                !data.personName.trim() ||
                data.personName.length > 100
            ) {
                return unknown;
            }

            return {
                intent: data.intent,
                personName: data.personName.trim()
            };

        case "FAMILY_COUNT":
        case "FAMILY_MEMBERS":
        case "GREETING":

            return {
                intent: data.intent
            };

        default:
            return unknown;
    }
}

module.exports = { validateIntent };