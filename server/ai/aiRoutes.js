// USER REQ AND RES
const express = require("express");

const { rateLimit } = require("express-rate-limit");

const { requireAuth } = require("../auth");

const { chat, confirmAction } = require("./aiController");
const router = express.Router();


// Validate browser request origin
function validateOrigin(req, res, next) {

    const allowedOrigin =
        process.env.FRONTEND_URL ||
        "http://localhost:5173";

    if (req.get("origin") !== allowedOrigin) {
        return res.status(403).json({
            success: false,
            error: "Request origin not allowed"
        });
    }

    if (!req.is("application/json")) {
        return res.status(415).json({
            success: false,
            error: "JSON request required"
        });
    }

    next();
}


// Per-user rate limiter
const aiRateLimiter = rateLimit({

    windowMs: 60 * 1000,

    limit: 20,

    standardHeaders: "draft-7",

    legacyHeaders: false,

    keyGenerator: (req) => {
        return String(req.userId);
    },

    message: {
        success: false,
        error: "Too many AI requests. Please try again later."
    }
});


// AI chat endpoint
router.post(
    "/chat",
    validateOrigin,
    requireAuth,
    aiRateLimiter,
    chat
);

// Send a relationship request the user has confirmed on a card
router.post(
    "/action",
    validateOrigin,
    requireAuth,
    aiRateLimiter,
    confirmAction
);
module.exports = router;