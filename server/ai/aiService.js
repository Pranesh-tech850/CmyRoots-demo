const { detectIntent } = require("./intentRouter");

const { extractIntent } = require("./providers/geminiProvider");

const { validateIntent } = require("./intentValidator");

const { formatConnections } = require("./connectionFormatter");

const {
    findFamilyMember,
    findRelationByPath,
    findRelationByLabel,
    findRelationship,
    getConnectionPath,
    getFamilyCount,
    getFamilyMembers
} = require("./familyTools");


// Format dynamic relationship results
function formatPathResult(result) {

    if (!result.found) {
        return result.message ||
            "I could not find this relationship in your family tree.";
    }

    const uniqueMatches = new Map();

    for (const person of result.matches) {
        uniqueMatches.set(person.id, person);
    }

    const matches = [...uniqueMatches.values()];

    const names = matches.map(person => person.name);

    if (matches.length > 1) {
        return `I found multiple matching family members: ${names.join(", ")}. Please be more specific.`;
    }

    return `Your ${result.path.join("'s ")} is ${names[0]}.`;
}


// Format extended relationship results
function formatLabelResult(result) {

    if (!result.found) {
        return result.message ||
            "Relationship not found in your family tree.";
    }

    const names = result.matches.map(person => person.name);

    if (names.length === 1) {
        return `Your ${result.relation} is ${names[0]}.`;
    }

    return `I found ${names.length} relatives matching ${result.relation}: ${names.join(", ")}.`;
}


// Main AI service
async function processMessage(
    username,
    message,
    { allowExternalTest = false } = {}
) {

    if (
        typeof username !== "string" ||
        !username.trim()
    ) {
        throw new Error("Authenticated username is required");
    }

    if (
        typeof message !== "string" ||
        !message.trim() ||
        message.length > 500
    ) {
        return {
            answer: "Please enter a valid question within 500 characters."
        };
    }

    let intent = detectIntent(message);

    let source = "local";


    // External AI fallback for controlled dummy-data tests only
    if (intent.intent === "LLM_REQUIRED") {

        if (
            !allowExternalTest ||
            process.env.AI_EXTERNAL_TEST_ENABLED !== "true"
        ) {
            return {
                intent: "UNKNOWN",
                source: "local",
                answer: "I couldn't understand your question. Please ask about your family members or relationships."
            };
        }

        intent = await extractIntent(message);

        source = "gemini";
    }


    // Validate detected intent
    intent = validateIntent(intent);

    let answer;
    let data = null;


    switch (intent.intent) {

        case "GREETING":

            answer = `Hello ${username}! How can I help you with your family tree?`;

            break;


        case "FIND_RELATION":

            data = await findFamilyMember(
                username,
                intent.relation
            );

            answer = formatPathResult(data);

            break;


        case "FIND_RELATION_BY_LABEL":

            data = await findRelationByLabel(
                username,
                intent.relation
            );

            answer = formatLabelResult(data);

            break;


        case "FIND_RELATION_BY_PATH":

            data = await findRelationByPath(
                username,
                intent.path
            );

            answer = formatPathResult(data);

            break;


        case "FIND_RELATIONSHIP":

            data = await findRelationship(
                username,
                intent.personName
            );

            answer = data.found
                ? `According to your family tree, ${data.name} is calculated to be your ${data.relation}.`
                : data.message;

            break;


        case "CONNECTION_PATH":

            data = await getConnectionPath(
                username,
                intent.personName
            );

            answer = data.found
                ? `Your calculated connection to ${data.name} is ${data.path.join(" to ")}. The relationship is ${data.relation}.`
                : data.message;

            break;


        case "FAMILY_COUNT":

            data = await getFamilyCount(username);

            answer = `You have ${data} visible relatives in your family tree.`;

            break;


        case "FAMILY_MEMBERS":

            data = await getFamilyMembers(username);

            answer = data.length
                ? `Your visible family members are ${data.map(person => person.name).join(", ")}.`
                : "No visible relatives found in your family tree.";

            break;


        default:

            answer = "I can help you understand your family relationships. Please ask a family-related question.";
    }


   const connections = formatConnections(
    intent.intent,
    data
);

return {
    intent: intent.intent,
    source,
    answer,
    connections
};
}

module.exports = { processMessage };