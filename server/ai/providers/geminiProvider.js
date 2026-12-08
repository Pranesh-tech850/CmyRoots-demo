const { GoogleGenAI } = require("@google/genai");

const { SYSTEM_PROMPT } = require("../systemPrompt");
const { INTENT_PROMPT } = require("../intentPrompt");

const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY
});

// Normal AI response
async function generateResponse(message) {
    try {
        const response = await ai.models.generateContent({
            model: process.env.AI_MODEL,
            contents: message,
            config: {
                systemInstruction: SYSTEM_PROMPT
            }
        });

        return response.text;

    } catch (error) {
        console.error("Gemini Provider Error:", error.message);
        throw error;
    }
}

// Natural language intent extraction
async function extractIntent(message) {
    try {
        const response = await ai.models.generateContent({
            model: process.env.AI_MODEL,
            contents: message,
            config: {
                systemInstruction: INTENT_PROMPT,
                responseMimeType: "application/json"
            }
        });

        return JSON.parse(response.text);

    } catch (error) {
        console.error("Intent extraction failed:", error.message);
        throw error;
    }
}

module.exports = {
    generateResponse,
    extractIntent
};