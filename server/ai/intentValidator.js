const { RELATIONSHIP_MAP } = require("./relationshipMap");
const { REQUEST_RELATIONS } = require("./actionParser");

const REQUEST_RELATION_VALUES = new Set(Object.values(REQUEST_RELATIONS));
const shortText = (v, max) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);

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


                    // Prepare (not send) a relationship request
        case "RELATIONSHIP_REQUEST": {
            const rawRelation = typeof data.relation === "string" ? data.relation.trim() : "";
            const relation = rawRelation
                ? rawRelation.charAt(0).toUpperCase() + rawRelation.slice(1).toLowerCase()
                : null;
            const email = typeof data.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email.trim())
                ? data.email.trim().toLowerCase()
                : null;

            return {
                intent: "RELATIONSHIP_REQUEST",
                relation: REQUEST_RELATION_VALUES.has(relation) ? relation : null,
                relationWord: shortText(data.relationWord || (REQUEST_RELATION_VALUES.has(relation) ? null : rawRelation.toLowerCase()), 30),
                personName: shortText(data.personName, 60),
                email,
                subjectName: shortText(data.subjectName, 60)
            };
        }

         case "APP_HELP":
            return {
                intent: "APP_HELP",
                question: typeof data.question === "string" ? data.question.slice(0, 500) : ""
            };
                    case "RELATION_BETWEEN": {
            const personName = shortText(data.personName, 80);
            const otherName = shortText(data.otherName, 80);
            return personName && otherName
                ? { intent: "RELATION_BETWEEN", personName, otherName }
                : { intent: "UNKNOWN" };
        }


        
                    case "SUGGESTION_DETAIL": {
            const index = Number(data.index);
            return Number.isInteger(index) && index >= -1 && index < 100
                ? { intent: "SUGGESTION_DETAIL", index }
                : { intent: "SUGGESTIONS" };
        }
        case "SUGGESTIONS":
        case "FAMILY_COUNT":
        case "FAMILY_MEMBERS":
        case "GREETING":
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