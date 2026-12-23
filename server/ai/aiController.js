
const { processMessage } = require("./aiService");
const { confirmRequest } = require("./requestActions");
const db = require("../db");

const isProduction = process.env.NODE_ENV === "production";

function serverError(res, error, label) {
    console.error(`${label} failed:`, error.stack || error.message);

    return res.status(500).json({
        success: false,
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

// ==========================================
// AI CHAT
// ==========================================

async function chat(req, res) {

    res.setHeader("Cache-Control", "no-store");

    try {

        if (process.env.AI_ENABLED !== "true") {
            return aiDisabled(res);
        }

        const username = req.username;
        const userId = req.userId;

        if (!username || !userId) {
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

        const question = message.trim();

        // Step 1: Save user question
        await db.saveAiMessage({
            userId,
            role: "user",
            content: question
        });

        // Step 2: Generate AI response
        const result = await processMessage(
            username,
            question,
            {
                draft: draft && typeof draft === "object"
                    ? draft
                    : null
            }
        );

        // Step 3: Save AI response
        await db.saveAiMessage({
            userId,
            role: "assistant",
            content: result.answer,
            metadata: {
                intent: result.intent || null,
                source: result.source || "local",
                connections: result.connections || []
            }
        });

        // Step 4: Return response to frontend
        return res.status(200).json({
            success: true,
            answer: result.answer,
            intent: result.intent || null,
            source: result.source || "local",
            connections: result.connections || [],
            action: result.action || null
        });

    } catch (error) {
        return serverError(res, error, "AI controller");
    }
}

// ==========================================
// GET AI CHAT HISTORY
// ==========================================

async function getHistory(req, res) {

    res.setHeader("Cache-Control", "no-store");

    try {

        const userId = req.userId;

        if (!userId) {
            return res.status(401).json({
                success: false,
                error: "Unauthorized"
            });
        }

        const messages = await db.getAiHistory(userId);

        return res.status(200).json({
            success: true,
            messages
        });

    } catch (error) {
        return serverError(res, error, "AI history");
    }
}

// ==========================================
// CONFIRM RELATIONSHIP REQUEST
// ==========================================

async function confirmAction(req, res) {

    res.setHeader("Cache-Control", "no-store");

    try {

        if (process.env.AI_ENABLED !== "true") {
            return aiDisabled(res);
        }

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

module.exports = {
    chat,
    getHistory,
    confirmAction
};
