const { processMessage } = require("./aiService");
const { confirmRequest } = require("./requestActions");

const isProduction = process.env.NODE_ENV === "production";

function serverError(res, error, label) {
    // Full error with file name and line number in the server terminal
    console.error(`${label} failed:`, error.stack || error.message);

    return res.status(500).json({
        success: false,
        // Shows the real reason while developing; hidden in production
        error: isProduction
            ? "Unable to process your question"
            : `Server error: ${error.message}`
    });
}

function aiDisabled(res) {
    return res.status(503).json({
        success: false,
        error: "AI assistant is currently unavailable"
    });
}

async function chat(req, res) {

    res.setHeader("Cache-Control", "no-store");

    try {

        if (process.env.AI_ENABLED !== "true") return aiDisabled(res);

        const username = req.username;

        if (!username) {
            return res.status(401).json({
                success: false,
                error: "Unauthorized"
            });
        }

        const { message, draft } = req.body || {};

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
            message.trim(),
            { draft: draft && typeof draft === "object" ? draft : null }
        );

        return res.status(200).json({
            success: true,
            answer: result.answer,
            intent: result.intent || null,
            source: result.source || "local",
            connections: result.connections || [],
            // A relationship request card waiting for the user's confirmation (never sent automatically)
            action: result.action || null
        });

    } catch (error) {
        return serverError(res, error, "AI controller");
    }
}

// The user pressed "Send" (or said "yes") on a request card
async function confirmAction(req, res) {

    res.setHeader("Cache-Control", "no-store");

    try {

        if (process.env.AI_ENABLED !== "true") return aiDisabled(res);

        if (!req.username) {
            return res.status(401).json({
                success: false,
                error: "Unauthorized"
            });
        }

        const { action } = req.body || {};

        if (!action || typeof action !== "object") {
            return res.status(400).json({
                success: false,
                error: "Nothing to confirm"
            });
        }

        const result = await confirmRequest({
            username: req.username,
            userEmail: req.user?.email,
            io: req.app.get("io"),
            action
        });

        if (!result.ok) {
            return res.status(400).json({
                success: false,
                error: result.error
            });
        }

        return res.status(200).json({
            success: true,
            answer: result.answer
        });

    } catch (error) {
        return serverError(res, error, "AI action");
    }
}

module.exports = { chat, confirmAction };