const { detectIntent } = require("./intentRouter");

const questions = [
    "Hello",
    "Who is my father?",
    "Who is my mother?",
    "Who is my mother-in-law?",
    "Who is my brother-in-law?",
    "Who is my grandfather?",
    "Who is my uncle?",
    "Who is my cousin?",
    "En appa yaaru?",
    "En sister oda son yaaru?",
    "Brother son son son",
    "Who is my father's father's father?",
    "Guru enakku enna relation?",
    "Show my connection path with Guru",
    "Show my family members",
    "How many family members do I have?",
    "What is the weather today?"
];

for (const question of questions) {
    console.log("\nQuestion:", question);
    console.log(JSON.stringify(detectIntent(question), null, 2));
}