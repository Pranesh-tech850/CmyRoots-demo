
/* =========================================================
   server/mailer.js

   Email providers:
     1. Brevo REST API (preferred)
     2. Nodemailer SMTP (alternative)
     3. Development mode

   Supports:
     - Signup OTP
     - Forgot password OTP
     - Family relationship request emails
========================================================= */

try {
  require("dotenv").config();
} catch {
  console.log(
    "DOTENV file is not found, continuing with shell environment variables"
  );
}

const nodemailer = require("nodemailer");

// ================= ENVIRONMENT VARIABLES =================

const {
  SMTP_HOST,
  SMTP_PORT,
  SMTP_USER,
  SMTP_PASS,
  MAIL_FROM,
  BREVO_API_KEY,
  BREVO_SENDER_EMAIL,
  BREVO_SENDER_NAME,
} = process.env;

// ================= PROVIDER CONFIGURATION =================

const isProduction = process.env.NODE_ENV === "production";

const brevoConfigured = Boolean(
  BREVO_API_KEY && BREVO_SENDER_EMAIL
);

const smtpConfigured = Boolean(
  SMTP_HOST && SMTP_USER && SMTP_PASS
);

const configured = brevoConfigured || smtpConfigured;

const port = Number(SMTP_PORT || 587);

// Create SMTP transporter only when Brevo is not configured

const transporter =
  !brevoConfigured && smtpConfigured
    ? nodemailer.createTransport({
        host: SMTP_HOST,
        port,
        secure: port === 465,
        auth: {
          user: SMTP_USER,
          pass: SMTP_PASS,
        },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
      })
    : null;

// ================= PROVIDER STATUS =================

if (brevoConfigured) {
  console.log("✉️ Brevo email API configured");
} else if (smtpConfigured) {
  console.log("✉️ SMTP email configured");
} else {
  console.warn("⚠️ Email provider not configured");
}

// ================= HELPER FUNCTIONS =================

const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c]
  );

const isDemoAddress = (addr) =>
  /@example\.(com|org|net)$/i.test(addr);

const isDevMail = !configured && !isProduction;

// ================= BREVO EMAIL API =================

async function sendBrevoEmail({
  to,
  subject,
  text,
  html,
}) {
  const response = await fetch(
    "https://api.brevo.com/v3/smtp/email",
    {
      method: "POST",

      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "api-key": BREVO_API_KEY,
      },

      body: JSON.stringify({
        sender: {
          name: BREVO_SENDER_NAME || "CmyRoots",
          email: BREVO_SENDER_EMAIL,
        },

        to: [
          {
            email: to,
          },
        ],

        subject: subject,
        textContent: text,
        htmlContent: html,
      }),

      signal: AbortSignal.timeout(15000),
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    console.error("Brevo email API failed:", {
      status: response.status,
      code: data.code,
    });

    throw new Error(
      `Brevo email delivery failed (HTTP ${response.status})`
    );
  }

  console.log("✉️ Email accepted by Brevo:", {
    messageId: data.messageId,
  });

  return {
    dev: false,
    provider: "brevo",
    messageId: data.messageId,
  };
}

// ================= COMMON EMAIL FUNCTION =================

async function sendMail({
  to,
  subject,
  text,
  html,
}) {
  if (!to || typeof to !== "string") {
    throw new Error("Recipient email is required");
  }

  // Demo addresses must not receive real emails

  if (isDemoAddress(to)) {
    if (isProduction) {
      throw new Error(
        "Demo email addresses are not supported in production"
      );
    }

    console.log(
      `\n✉️ [DEV MODE] Demo email NOT sent\n` +
      `To: ${to}\n` +
      `Subject: ${subject}\n${text}\n`
    );

    return { dev: true };
  }

  // Development mode

  if (!configured) {
    if (isProduction) {
      throw new Error("Email provider is not configured");
    }

    console.log(
      `\n✉️ [DEV MODE] Email NOT sent\n` +
      `To: ${to}\n` +
      `Subject: ${subject}\n${text}\n`
    );

    return { dev: true };
  }

  // Preferred provider: Brevo REST API

  if (brevoConfigured) {
    return sendBrevoEmail({
      to,
      subject,
      text,
      html,
    });
  }

  // Alternative provider: Nodemailer SMTP

  if (transporter) {
    const info = await transporter.sendMail({
      from: MAIL_FROM || SMTP_USER,
      to,
      subject,
      text,
      html,
    });

    console.log("✉️ Email accepted by SMTP:", {
      messageId: info.messageId,
    });

    return {
      dev: false,
      provider: "smtp",
      messageId: info.messageId,
    };
  }

  throw new Error("No email provider available");
}

// ================= RELATIONSHIP REQUEST EMAIL =================

function sendRequestEmail({
  to,
  toName,
  fromName,
  fromEmail,
  subjectName,
  relation,
  link,
  isRegistered = true,
}) {
  const who = fromEmail
    ? `${fromName} (${fromEmail})`
    : fromName;

  const whose = subjectName
    ? `${subjectName}'s`
    : "their";

  const subject =
    `${fromName} wants to connect with you on CmyRoots`;

  const newUserText = isRegistered
    ? ""
    : `You look new to CmyRoots. To accept this request you first need an account: create one ` +
      `using THIS email address (${to}), then accept the relation.\n\n`;

  const text =
    `Hi ${toName || ""},\n\n` +
    `${who} says you are ${whose} ${relation}.\n\n` +
    newUserText +
    `If you know this person, open the link below and press Accept.\n` +
    `If you don't know them, just ignore this email - nothing will be added.\n\n` +
    `${link}\n\n` +
    `This link expires in 7 days.\n`;

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px">

      <h2 style="margin-top:0">
        Family connection request
      </h2>

      <p>
        <strong>${esc(who)}</strong>
        says you are ${esc(whose)}
        <strong>${esc(relation)}</strong>.
      </p>

      ${
        isRegistered
          ? ""
          : `<div style="background:#fef3c7;border:1px solid #fcd34d;border-radius:8px;padding:12px 14px;margin:16px 0;font-size:14px">

              <strong>You look new to CmyRoots.</strong>
              <br>

              To accept this request,
              <strong>create an account first</strong>
              using this email address
              (<strong>${esc(to)}</strong>),
              then accept the relation.

            </div>`
      }

      <p>Is this person your connection?</p>

      <p style="margin:24px 0">

        <a href="${esc(link)}"
           style="background:#111;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none">

          Review request

        </a>

      </p>

      <p style="color:#6b7280;font-size:13px">

        Nothing is added to the family tree unless you accept.
        If you don't know this person, ignore this email.
        The link expires in 7 days.

      </p>

    </div>
  `;

  return sendMail({
    to,
    subject,
    text,
    html,
  });
}

// ================= OTP EMAIL =================

async function sendOtpEmail({
  to,
  name,
  code,
  purpose,
  minutes,
}) {
  if (!configured && !isDevMail) {
    throw new Error(
      "Email provider is not configured, so the code could not be emailed"
    );
  }

  const isReset = purpose === "reset";

  const title = isReset
    ? "Reset your password"
    : "Verify your email";

  const line = isReset
    ? "Use this code to choose a new CmyRoots password:"
    : "Use this code to finish creating your CmyRoots account:";

  const ignore = isReset
    ? "If you did not ask for this, ignore this email. Your password has not changed."
    : "If you did not sign up, ignore this email. No account will be created.";

  return sendMail({
    to,

    subject: `${code} is your CmyRoots code`,

    text:
      `Hi ${name || ""},\n\n` +
      `${line}\n\n` +
      `    ${code}\n\n` +
      `The code expires in ${minutes} minutes. Never share it with anyone.\n` +
      `${ignore}\n`,

    html: `
      <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px">

        <h2 style="margin-top:0">
          ${title}
        </h2>

        <p>Hi ${esc(name || "")},</p>

        <p>${line}</p>

        <p style="margin:24px 0;font-size:32px;font-weight:bold;letter-spacing:8px">

          ${esc(code)}

        </p>

        <p style="color:#6b7280;font-size:13px">

          The code expires in ${minutes} minutes.
          Never share it with anyone.

          ${ignore}

        </p>

      </div>
    `,
  });
}

// ================= EXPORTS =================

module.exports = {
  sendRequestEmail,
  sendOtpEmail,
  isDevMail,
};
