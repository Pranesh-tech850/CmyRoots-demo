require("dotenv").config();

const {
    processMessage
} = require("./aiService");


async function test() {

    const username = "Balaji";

    const questions = [

        "Hello",

        "Who is my sister?",

        "How many family members do I have?",

        "En sister oda son yaaru?",

        "En sister oda husband yaaru?",

        "En sister oda father oda father yaaru?",

        "Brother son son son",

        "Show my family members"

    ];

    try {

        for (const question of questions) {

            console.log("\n========================");

            console.log("Question:", question);

            const result = await processMessage(
                username,
                question
            );

            console.log("Intent:", result.intent);

            console.log("Source:", result.source);

            console.log("Answer:", result.answer);
        }

    } catch (error) {

        console.error("Test failed:", error.message);

        process.exitCode = 1;

    } finally {

        process.exit(process.exitCode || 0);
    }
}

test();