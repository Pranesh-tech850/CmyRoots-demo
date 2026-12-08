require("dotenv").config();

const { generateResponse } = require("./providers/geminiProvider");

async function test() {
    try {
        const result = await generateResponse(
            "Who are you??"
        );

        console.log("AI Response:", result);

    } catch (error) {
        console.error("Test failed:", error.message);
    }
}

test();