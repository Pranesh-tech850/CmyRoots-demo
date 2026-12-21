const crypto = require("crypto");
const express = require("express");
const db = require("./db");
const { sendOtpEmail, isDevMail } = require("./mailer");

/* =========================================================
   SESSION CONFIGURATION
========================================================= */

const COOKIE_NAME = "cmyroots_session";

// Remember me: 30 days
const REMEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// Without remember me: 12 hours
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const isProduction = process.env.NODE_ENV === "production";

// Default: lax.
// For a cross-site frontend/backend deployment, configure:
// COOKIE_SAME_SITE=none
const COOKIE_SAME_SITE = (
  process.env.COOKIE_SAME_SITE || "lax"
).toLowerCase();

if (!["lax", "strict", "none"].includes(COOKIE_SAME_SITE)) {
  throw new Error("Invalid COOKIE_SAME_SITE configuration");
}

if (COOKIE_SAME_SITE === "none" && !isProduction) {
  throw new Error(
    "SameSite=None requires production HTTPS configuration"
  );
}

const cookieOptions = {
  httpOnly: true,
  secure: isProduction || COOKIE_SAME_SITE === "none",
  sameSite: COOKIE_SAME_SITE,
  path: "/",
};


/* =========================================================
   SESSION TOKEN HELPERS
========================================================= */

function createSessionToken() {
  return crypto.randomBytes(32).toString("hex");
}

// Read the session token from the browser cookie.
function getCookieToken(req) {
  const cookieHeader = req?.headers?.cookie || "";

  const cookies = cookieHeader.split(";");

  for (const cookie of cookies) {
    const separatorIndex = cookie.indexOf("=");

    if (separatorIndex === -1) continue;

    const name = cookie.slice(0, separatorIndex).trim();
    const value = cookie.slice(separatorIndex + 1).trim();

    if (name === COOKIE_NAME) {
      try {
        return decodeURIComponent(value);
      } catch {
        return null;
      }
    }
  }

  return null;
}


// Send the session token as an HttpOnly cookie.
function setSessionCookie(res, token, remember) {
  const options = { ...cookieOptions };

  // Remember me = persistent browser cookie.
  // Otherwise, browser session cookie.
  if (remember) {
    options.maxAge = REMEMBER_TTL_MS;
  }

  res.cookie(COOKIE_NAME, token, options);
}


// Clear the browser cookie during logout.
function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, cookieOptions);
}


/* =========================================================
   PASSWORD HASHING (SCRYPT)
========================================================= */

const scrypt = (password, salt) =>
  new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      64,
      { N: 16384, r: 8, p: 1 },
      (err, key) => {
        if (err) return reject(err);
        resolve(key);
      }
    );
  });


async function hashPassword(password) {
  const salt = crypto.randomBytes(16);

  const key = await scrypt(password, salt);

  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}


async function verifyPassword(password, stored) {
  const [scheme, saltHex, keyHex] =
    String(stored || "").split("$");

  if (
    scheme !== "scrypt" ||
    !/^[a-f0-9]{32}$/i.test(saltHex || "") ||
    !/^[a-f0-9]{128}$/i.test(keyHex || "")
  ) {
    return false;
  }

  const expected = Buffer.from(keyHex, "hex");

  const actual = await scrypt(
    password,
    Buffer.from(saltHex, "hex")
  );

  return (
    expected.length === actual.length &&
    crypto.timingSafeEqual(expected, actual)
  );
}


// Used when the account does not exist.
// This helps reduce username-enumeration timing differences.
const DUMMY_HASH =
  "scrypt$" +
  "00".repeat(16) +
  "$" +
  "00".repeat(64);


/* =========================================================
   SIGNUP VALIDATION
========================================================= */

const NAME_RE =
  /^[\p{L}\p{N}][\p{L}\p{N} .'_-]{1,38}[\p{L}\p{N}.]$/u;

const EMAIL_RE =
  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;


const cleanName = (value) =>
  String(value || "")
    .replace(/\s+/g, " ")
    .trim();


function validatePassword(password) {
  if (
    typeof password !== "string" ||
    password.length < 8
  ) {
    return "Password must be at least 8 characters";
  }

  if (password.length > 100) {
    return "Password is too long";
  }

  if (
    !/[A-Za-z]/.test(password) ||
    !/\d/.test(password)
  ) {
    return "Password must contain at least one letter and one number";
  }

  return null;
}


function validateSignup({
  username,
  email,
  gender,
  password,
}) {
  const name = cleanName(username);

  const cleanEmail = String(email || "").trim();

  if (!NAME_RE.test(name)) {
    return "Name must be 3 to 40 characters: letters, numbers, spaces and . ' _ - only";
  }

  if (
    !EMAIL_RE.test(cleanEmail) ||
    cleanEmail.length > 120
  ) {
    return "Please enter a valid email address";
  }

  if (gender && !["M", "F"].includes(gender)) {
    return "Invalid gender";
  }

  return validatePassword(password);
}


/* =========================================================
   RATE LIMITING
========================================================= */

const attempts = new Map();

function limited(
  ip,
  max = 10,
  windowMs = 10 * 60 * 1000
) {
  const now = Date.now();

  const a = attempts.get(ip);

  if (!a || a.resetAt < now) {
    attempts.set(ip, {
      count: 1,
      resetAt: now + windowMs,
    });

    return false;
  }

  a.count += 1;

  return a.count > max;
}


// Remove expired rate-limit entries.
setInterval(() => {
  const now = Date.now();

  for (const [ip, a] of attempts) {
    if (a.resetAt < now) {
      attempts.delete(ip);
    }
  }
}, 5 * 60 * 1000).unref();


/* =========================================================
   ONE-TIME CODES (OTP)
========================================================= */

const CODE_MINUTES = 10;
const RESEND_SECONDS = 30;

// Same text for wrong, expired, used-up and unknown codes, so it never
// reveals whether an account exists.
const BAD_CODE =
  "That code is wrong or has expired. Use the code from the newest email, or ask for a new one.";

const createCode = () =>
  String(crypto.randomInt(0, 1000000)).padStart(6, "0");

// Stops one inbox from being flooded. Returns an error text or null.
function emailLimit(purpose, email) {
  if (limited(`wait:${purpose}:${email}`, 1, RESEND_SECONDS * 1000)) {
    return `Please wait ${RESEND_SECONDS} seconds before asking for another code`;
  }

  if (limited(`mails:${purpose}:${email}`, 8, 60 * 60 * 1000)) {
    return "Too many codes were sent to this email. Try again in an hour.";
  }

  return null;
}

async function issueCode({ id, purpose, email, name, payload }) {
  const code = createCode();

  await db.saveCode({
    id,
    purpose,
    email,
    payload,
    codeHash: await hashPassword(code),
    expiresAt: new Date(Date.now() + CODE_MINUTES * 60 * 1000),
  });

  await sendOtpEmail({ to: email, name, code, purpose, minutes: CODE_MINUTES });
}

// Returns the stored row when the code is right, otherwise null.
async function checkCode({ id, purpose, code }) {
  const row =
    typeof id === "string" && id.length === 64
      ? await db.takeCodeAttempt(id, purpose)
      : null;

  const ok = await verifyPassword(
    String(code ?? "").trim().slice(0, 20),
    row?.code_hash || DUMMY_HASH
  );

  return row && ok ? row : null;
}


/* =========================================================
   PUBLIC USER
========================================================= */

// Never send password_hash or session tokens to frontend.
const publicUser = (user) => ({
  name: user.username,
  email: user.email,
  gender: user.gender,
  avatar: user.avatar || "👤",
});


/* =========================================================
   CREATE DATABASE SESSION
========================================================= */

async function createLoginSession(
  user,
  res,
  remember = true
) {
  if (!user?.id) {
    throw new Error("User database ID is missing");
  }

  // Generate a random session token.
  const token = createSessionToken();

  // Determine expiry.
  const ttl = remember
    ? REMEMBER_TTL_MS
    : SESSION_TTL_MS;

  const expiresAt = new Date(Date.now() + ttl);

  // Store only the SHA-256 hash in PostgreSQL.
  await db.createSession(
    user.id,
    token,
    expiresAt
  );

  // Send the original token through an HttpOnly cookie.
  setSessionCookie(res, token, remember);
}


/* =========================================================
   AUTHENTICATION MIDDLEWARE
========================================================= */

async function requireAuth(req, res, next) {
  try {
    // Read session token from cookie.
    const token = getCookieToken(req);

    if (!token) {
      return res.status(401).json({
        error: "Please log in",
      });
    }

    // Validate session against PostgreSQL.
    const session = await db.findSession(token);

    if (!session) {
      clearSessionCookie(res);

      return res.status(401).json({
        error: "Session expired. Please log in again.",
      });
    }

    // Attach authenticated user information.
    req.username = session.username;

    // Actual users table primary key.
    req.userId = session.user_id;

    req.user = {
      username: session.username,
      email: session.email,
      gender: session.gender,
      avatar: session.avatar,
    };

    // Primary key of user_sessions.
    req.sessionId = session.session_id;

    return next();

  } catch (err) {
    console.error(
      "Authentication failed:",
      err.message
    );

    return res.status(500).json({
      error: "Authentication error",
    });
  }
}


/* =========================================================
   AUTHENTICATION ROUTES
========================================================= */

function registerAuthRoutes(
  app,
  { onNewMember, onLogout, onPasswordReset } = {}
) {
  const json = express.json({
    limit: "10kb",
  });


  /* -------------------------------------------------------
     SIGNUP, STEP 1: check the details and email a code.
     No account exists until the code is entered.
  ------------------------------------------------------- */

  app.post(
    "/api/auth/signup",
    json,
    async (req, res) => {
      try {
        if (limited(`signup:${req.ip}`, 20)) {
          return res.status(429).json({
            error: "Too many attempts. Try again in a few minutes.",
          });
        }

        const body = req.body || {};

        const problem = validateSignup(body);

        if (problem) {
          return res.status(400).json({
            error: problem,
          });
        }

        const username = cleanName(body.username);

        const email = String(body.email)
          .trim()
          .toLowerCase();

        const conflict = await db.signupConflict({ username, email });

        if (conflict) {
          return res.status(409).json({ error: conflict });
        }

        const tooMany = emailLimit("signup", email);

        if (tooMany) {
          return res.status(429).json({ error: tooMany });
        }

        // This id goes only to the browser that signed up. Somebody else signing up
        // with the same email gets a different id, so they cannot swap the password.
        const verificationId = createSessionToken();

        try {
          await issueCode({
            id: verificationId,
            purpose: "signup",
            email,
            name: username,
            payload: {
              username,
              gender: body.gender || null,
              passwordHash: await hashPassword(body.password),
            },
          });
        } catch (err) {
          console.error("Signup code not sent:", err.message);
          attempts.delete(`wait:signup:${email}`);

          return res.status(502).json({
            error: "We could not send the verification email. Please try again.",
          });
        }

        return res.status(202).json({
          pending: true,
          verificationId,
          email,
          resendIn: RESEND_SECONDS,
          devMail: isDevMail,
        });

      } catch (err) {
        console.error(
          "Signup failed:",
          err.message
        );

        return res.status(500).json({
          error: "Could not create the account",
        });
      }
    }
  );


  /* -------------------------------------------------------
     SIGNUP, STEP 2: enter the code -> account + login
  ------------------------------------------------------- */

  app.post(
    "/api/auth/signup/verify",
    json,
    async (req, res) => {
      try {
        if (limited(`verify:${req.ip}`, 30)) {
          return res.status(429).json({
            error: "Too many attempts. Try again in a few minutes.",
          });
        }

        const { verificationId, code } = req.body || {};

        const row = await checkCode({
          id: verificationId,
          purpose: "signup",
          code,
        });

        if (!row || !(await db.consumeCode(verificationId))) {
          return res.status(400).json({ error: BAD_CODE });
        }

        // Create PostgreSQL account.
        const created = await db.createAccount({
          username: row.payload.username,
          email: row.email,
          gender: row.payload.gender,
          passwordHash: row.payload.passwordHash,
        });

        // The name or email was taken while the code was on its way.
        if (created.error) {
          return res.status(409).json({
            code: "RESTART",
            error: created.error,
          });
        }

        // Synchronize newly registered member if configured.
        if (onNewMember) {
          await onNewMember(created.user);
        }

        // Create database session and browser cookie.
        await createLoginSession(
          created.user,
          res,
          req.body.remember !== false
        );

        return res.status(201).json({
          user: publicUser(created.user),
        });

      } catch (err) {
        console.error(
          "Signup verification failed:",
          err.message
        );

        return res.status(500).json({
          error: "Could not create the account",
        });
      }
    }
  );


  /* -------------------------------------------------------
     FORGOT PASSWORD, STEP 1: email a code.
     The answer is the same whether or not the account exists.
  ------------------------------------------------------- */

  app.post(
    "/api/auth/forgot-password",
    json,
    async (req, res) => {
      if (limited(`forgot:${req.ip}`, 10)) {
        return res.status(429).json({
          error: "Too many attempts. Try again in a few minutes.",
        });
      }

      const email = String(req.body?.email || "")
        .trim()
        .toLowerCase();

      if (!EMAIL_RE.test(email) || email.length > 120) {
        return res.status(400).json({
          error: "Please enter a valid email address",
        });
      }

      const tooMany = emailLimit("reset", email);

      if (tooMany) {
        return res.status(429).json({ error: tooMany });
      }

      const resetId = createSessionToken();

      // Answer first: the response time must not reveal if the account exists.
      res.json({
        resetId,
        email,
        resendIn: RESEND_SECONDS,
        devMail: isDevMail,
      });

      try {
        const user = await db.findAccount(email);

        if (user?.password_hash) {
          await issueCode({
            id: resetId,
            purpose: "reset",
            email,
            name: user.username,
            payload: { userId: String(user.id) },
          });
        }
      } catch (err) {
        console.error("Password reset code not sent:", err.message);
      }
    }
  );


  /* -------------------------------------------------------
     FORGOT PASSWORD, STEP 2: code + new password
  ------------------------------------------------------- */

  app.post(
    "/api/auth/reset-password",
    json,
    async (req, res) => {
      try {
        if (limited(`verify:${req.ip}`, 30)) {
          return res.status(429).json({
            error: "Too many attempts. Try again in a few minutes.",
          });
        }

        const { resetId, code, password } = req.body || {};

        const problem = validatePassword(password);

        if (problem) {
          return res.status(400).json({ error: problem });
        }

        const row = await checkCode({
          id: resetId,
          purpose: "reset",
          code,
        });

        const user =
          row &&
          (await db.resetPassword({
            id: resetId,
            userId: row.payload.userId,
            passwordHash: await hashPassword(password),
          }));

        if (!user) {
          return res.status(400).json({ error: BAD_CODE });
        }

        if (onPasswordReset) {
          onPasswordReset(user.username);
        }

        return res.json({ ok: true });

      } catch (err) {
        console.error(
          "Password reset failed:",
          err.message
        );

        return res.status(500).json({
          error: "Could not reset the password",
        });
      }
    }
  );


  /* -------------------------------------------------------
     LOGIN
  ------------------------------------------------------- */

  app.post(
    "/api/auth/login",
    json,
    async (req, res) => {
      try {
        if (limited(req.ip)) {
          return res.status(429).json({
            error: "Too many attempts. Try again in a few minutes.",
          });
        }

        const {
          identifier,
          password,
        } = req.body || {};

        if (
          typeof identifier !== "string" ||
          !identifier.trim() ||
          typeof password !== "string" ||
          password.length === 0 ||
          password.length > 100
        ) {
          return res.status(400).json({
            error: "Enter your name or email and your password",
          });
        }

        // Find account by username or email.
        const user = await db.findAccount(identifier);

        // Verify password.
        const ok = await verifyPassword(
          password,
          user?.password_hash || DUMMY_HASH
        );

        if (
          !user ||
          !user.password_hash ||
          !ok
        ) {
          return res.status(401).json({
            error: "Wrong name/email or password",
          });
        }

        const remember =
          req.body?.remember !== false;

        // Create new PostgreSQL session.
        await createLoginSession(
          user,
          res,
          remember
        );

        return res.json({
          user: publicUser(user),
        });

      } catch (err) {
        console.error(
          "Login failed:",
          err.message
        );

        return res.status(500).json({
          error: "Could not log in",
        });
      }
    }
  );


  /* -------------------------------------------------------
     CURRENT USER / RESTORE SESSION
  ------------------------------------------------------- */

  app.get(
    "/api/auth/me",
    requireAuth,
    async (req, res) => {
      try {
        return res.json({
          user: publicUser({
            username: req.user.username,
            email: req.user.email,
            gender: req.user.gender,
            avatar: req.user.avatar,
          }),
        });

      } catch (err) {
        console.error(
          "Session check failed:",
          err.message
        );

        return res.status(500).json({
          error: "Server error",
        });
      }
    }
  );


  /* -------------------------------------------------------
     LOGOUT
  ------------------------------------------------------- */

  app.post(
    "/api/auth/logout",
    async (req, res) => {
      try {
        const token = getCookieToken(req);

        if (token) {
          // Find session before deleting it.
          const session = await db.findSession(token);

          // Delete the session from PostgreSQL.
          await db.deleteSession(token);

          // Disconnect sockets for this exact session.
          if (session && onLogout) {
            await onLogout(session);
          }
        }

        // Remove browser cookie.
        clearSessionCookie(res);

        return res.json({
          message: "Logged out successfully",
        });

      } catch (err) {
        console.error(
          "Logout failed:",
          err.message
        );

        return res.status(500).json({
          error: "Could not log out",
        });
      }
    }
  );
}


/* =========================================================
   EXPORTS
========================================================= */

module.exports = {
  registerAuthRoutes,
  requireAuth,
  hashPassword,
  verifyPassword,
  validateSignup,
  getCookieToken,
};