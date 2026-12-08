const { detectIntent } = require("./intentRouter");

const questions = [
    "Who is my father?",
    "Who is my mother?",
    "En appa yaaru?",
    "Who is my grandfather?",
    "How many family members do I have?",
    "Ravi enakku enna relation?",
    "Hello",
    ""
];

for (const question of questions) {
    console.log("Question:", question);
    console.log("Intent:", detectIntent(question));
    console.log("----------------------------");
}