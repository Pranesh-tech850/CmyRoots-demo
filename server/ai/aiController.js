const { processMessage } = require("./aiService");

async function chat(req, res) {

    res.setHeader("Cache-Control", "no-store");

    try {

        if (process.env.AI_ENABLED !== "true") {
            return res.status(503).json({
                success: false,
                error: "AI assistant is currently unavailable"
            });
        }

        const username = req.username;

        if (!username) {
            return res.status(401).json({
                success: false,
                error: "Unauthorized"
            });
        }

        const { message } = req.body || {};

        if (
            typeof message !== "string" ||
            !message.trim() ||
            message.length > 500
        ) {
            return res.status(400).json({
                success: false,
                error: "Enter a valid question within 500 characters"
            });
        }

        const result = await processMessage(
            username,
            message.trim()
        );

        return res.status(200).json({
            success: true,
            answer: result.answer,
            intent: result.intent || null,
            source: result.source || "local",
            connections: result.connections || []
        });

    } catch (error) {

        console.error("AI controller failed:", error.name);

        return res.status(500).json({
            success: false,
            error: "Unable to process your question"
        });
    }
}

module.exports = { chat };