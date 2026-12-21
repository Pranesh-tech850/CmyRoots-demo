/* =========================================================
   server/mailer.js

   Sends the "relationship request" email.

   Configure in server/.env (see .env.example):
     SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM

   DEV MODE: if SMTP is not configured, or the address is an
   @example.com demo address, nothing is sent. The link is
   printed in the server console instead so you can test.
========================================================= */

try {
  require("dotenv").config();
} catch {
  /* dotenv is optional; env vars can also come from the shell */
  console.log("DOTENV file is not found, continuing with shell environment variables");
}

const nodemailer = require("nodemailer");

const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM } = process.env;

const configured = Boolean(SMTP_HOST && SMTP_USER && SMTP_PASS);
const port = Number(SMTP_PORT || 587);

const transporter = configured
  ? nodemailer.createTransport({
      host: SMTP_HOST,
      port,
      secure: port === 465, // 465 = SSL, 587 = STARTTLS
      auth: { user: SMTP_USER, pass: SMTP_PASS },
      connectionTimeout: 10000, // fail with an error instead of hanging
    })
  : null;


  if (transporter) {
  transporter.verify()
    .then(() => {
      console.log("SMTP connection successful");
    })
    .catch((err) => {
      console.error("SMTP verification failed:", {
        message: err.message,
        code: err.code,
        command: err.command,
      });
    });
}
if (!configured) {
  console.log(
    "✉️  SMTP not configured -> emails will be printed in this console (dev mode)"
  );
}

const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );

const isDemoAddress = (addr) => /@example\.(com|org|net)$/i.test(addr);

async function sendMail({ to, subject, text, html }) {
  if (!transporter || isDemoAddress(to)) {
    console.log(
      `\n✉️  [DEV MODE] email NOT sent (${
        !transporter ? "no SMTP configured" : "demo @example.com address"
      })\n   to: ${to}\n   subject: ${subject}\n${text}\n`
    );
    return { dev: true };
  }
  await transporter.sendMail({
    from: MAIL_FROM || SMTP_USER,
    to,
    subject,
    text,
    html,
  });
  return { dev: false };
}

/* the email the recipient receives */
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
  const who = fromEmail ? `${fromName} (${fromEmail})` : fromName;
  /* "their Mother"  or, for a grandparent, "Robert's Father" */
  const whose = subjectName ? `${subjectName}'s` : "their";
  const subject = `${fromName} wants to connect with you on CmyRoots`;

  /* extra guidance for people who have no CmyRoots account yet */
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
    <h2 style="margin-top:0">Family connection request</h2>
    <p><strong>${esc(who)}</strong> says you are ${esc(whose)} <strong>${esc(relation)}</strong>.</p>
    ${
      isRegistered
        ? ""
        : `<div style="background:#fef3c7;border:1px solid #fcd34d;border-radius:8px;padding:12px 14px;margin:16px 0;font-size:14px">
            <strong>You look new to CmyRoots.</strong><br>
            To accept this request, <strong>create an account first</strong> using this email address
            (<strong>${esc(to)}</strong>), then accept the relation.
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
      If you don't know this person, ignore this email. The link expires in 7 days.
    </p>
  </div>`;

  return sendMail({ to, subject, text, html });
}

/* True when emails are only printed in the server console (no SMTP on a dev machine) */
const isDevMail = !configured && process.env.NODE_ENV !== "production";

/* The 6-digit code for signup or for a forgotten password.
   purpose = "signup" | "reset" */
async function sendOtpEmail({ to, name, code, purpose, minutes }) {
  if (!configured && !isDevMail) {
    throw new Error("SMTP is not configured, so the code could not be emailed");
  }

  const isReset = purpose === "reset";
  const title = isReset ? "Reset your password" : "Verify your email";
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
      `Hi ${name || ""},\n\n${line}\n\n    ${code}\n\n` +
      `The code expires in ${minutes} minutes. Never share it with anyone.\n${ignore}\n`,
    html: `
  <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px">
    <h2 style="margin-top:0">${title}</h2>
    <p>Hi ${esc(name || "")},</p>
    <p>${line}</p>
    <p style="margin:24px 0;font-size:32px;font-weight:bold;letter-spacing:8px">${esc(code)}</p>
    <p style="color:#6b7280;font-size:13px">
      The code expires in ${minutes} minutes. Never share it with anyone. ${ignore}
    </p>
  </div>`,
  });
}

module.exports = { sendRequestEmail, sendOtpEmail, isDevMail };