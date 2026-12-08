const { detectIntent } = require("./intentRouter");
const { validateIntent } = require("./intentValidator");

const questions = [
    "Who is my father?",
    "Who is my mother-in-law?",
    "Who is my brother-in-law?",
    "Who is my grandfather?",
    "Who is my uncle?",
    "En sister oda son yaaru?",
    "Brother son son son",
    "Guru enakku enna relation?",
    "Show my family members"
];

for (const question of questions) {

    const intent = detectIntent(question);
    const validated = validateIntent(intent);

    console.log("\nQuestion:", question);
    console.log("Validated:", JSON.stringify(validated));
}

// Invalid relationship test
console.log("\nInvalid relationship:");

console.log(validateIntent({
    intent: "FIND_RELATION",
    relation: "invalid"
}));

// Incorrect path test
console.log("\nIncorrect path:");

console.log(validateIntent({
    intent: "FIND_RELATION_BY_LABEL",
    relation: "mother-in-law",
    paths: [["father"]]
}));

// Invalid dynamic path test
console.log("\nInvalid dynamic path:");

console.log(validateIntent({
    intent: "FIND_RELATION_BY_PATH",
    path: ["father", "invalid"]
}));