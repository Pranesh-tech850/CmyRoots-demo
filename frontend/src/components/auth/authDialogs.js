import { Swal, notifySuccess } from "../alerts";
import {
  verifySignup,
  requestPasswordReset,
  resetPassword,
} from "./authapi";
const AUTH_DIALOG_THEME = {
  width: 420,
  background: "#ffffff",
  color: "#222222",
  buttonsStyling: false,
  customClass: {
    popup: "auth-dialog",
    title: "auth-dialog-title",
    htmlContainer: "auth-dialog-content",
    input: "auth-dialog-input",
    actions: "auth-dialog-actions",
    confirmButton: "auth-dialog-confirm",
    cancelButton: "auth-dialog-cancel",
    denyButton: "auth-dialog-resend",
    validationMessage: "auth-dialog-error",
    loader: "auth-dialog-loader",
  },
};
/* SweetAlert popups for the emailed codes: signup verification and forgot password. */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const CODE_INPUT =
  `<input id="otp-code" class="swal2-input otp-code" type="text" inputmode="numeric" ` +
  `autocomplete="one-time-code" maxlength="6" placeholder="000000" aria-label="6-digit code">`;

const devNote = (on) =>
  on ? `<p class="otp-note">Email is not set up yet: the code is printed in the server console.</p>` : "";

const field = (id) => Swal.getPopup().querySelector(`#${id}`);

const readCode = () => {
  const code = field("otp-code").value.trim();
  if (/^\d{6}$/.test(code)) return code;
  Swal.showValidationMessage("Enter the 6-digit code from the email");
  return null;
};

/* A code popup with a "Resend code" button that is locked while the timer runs. */
function codeDialog({ resendIn, resend, onSubmit, ...options }) {
  let timer = null;
  let left = 0; // seconds until another code may be requested

  const lockResend = (seconds) => {
    const button = Swal.getDenyButton();
    left = seconds;
    clearInterval(timer);
    const tick = () => {
      button.disabled = left > 0;
      button.textContent = left > 0 ? `Resend in ${left}s` : "Resend code";
      if (left <= 0) clearInterval(timer);
    };
    tick();
    timer = setInterval(() => {
      left -= 1;
      tick();
    }, 1000);
  };

  return Swal.fire({
    ...AUTH_DIALOG_THEME,

  showCancelButton: true,
  showDenyButton: true,
  reverseButtons: true,
  denyButtonText: "Resend code",
  allowOutsideClick: false,
  showLoaderOnConfirm: true,

  ...options,

    didOpen: (popup) => {
      const code = field("otp-code");
      code.focus();
      code.addEventListener("input", () => {
        code.value = code.value.replace(/\D/g, "");
        Swal.resetValidationMessage();
      });
      popup.querySelectorAll("input").forEach((input) =>
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            Swal.clickConfirm();
          }
        })
      );
      lockResend(resendIn);
    },

    preConfirm: async () => {
      try {
        return await onSubmit();
      } catch (err) {
        if (err.code === "RESTART") return { restart: err.message };
        Swal.showValidationMessage(esc(err.message));
        return false;
      }
    },

    /* returning false keeps the popup open */
    preDeny: async () => {
      // SweetAlert re-enables all buttons after a wrong code, so check the timer too
      if (left > 0) return false;
      Swal.resetValidationMessage();
      try {
        lockResend(await resend());
        field("otp-code").value = "";
        field("otp-code").focus();
        field("otp-status").textContent = "A new code was sent. The old one no longer works.";
      } catch (err) {
        Swal.showValidationMessage(esc(err.message));
      }
      return false;
    },

    willClose: () => clearInterval(timer),
  });
}

/* pending = what the signup request answered.
   Resolves { user }, { restart: "reason" } or null when it was closed.
   pending is updated on a resend, so the popup can be opened again later. */
export async function verifyEmailDialog(pending, { resend, remember }) {
  const result = await codeDialog({
    title: "Verify your email",
    html:
      `<p>We sent a 6-digit code to<br><b>${esc(pending.email)}</b></p>` +
      CODE_INPUT +
      `<p class="otp-note" id="otp-status">The code works for 10 minutes. Check your spam folder too.</p>` +
      devNote(pending.devMail),
    confirmButtonText: "Verify",
    cancelButtonText: "Back",
    resendIn: Math.max(0, Math.ceil((pending.resendAt - Date.now()) / 1000)),
    resend: async () => {
      Object.assign(pending, await resend());
      return pending.resendIn;
    },
    onSubmit: async () => {
      const code = readCode();
      return code ? verifySignup(pending.verificationId, code, remember) : false;
    },
  });

  return result.isConfirmed ? result.value : null;
}

/* Email -> code + new password. Resolves the email when the password was changed. */
export async function forgotPasswordDialog(startEmail = "") {
  const first = await Swal.fire({
  ...AUTH_DIALOG_THEME,

  title: "Forgot your password?",
  text: "Enter your registered email address to receive a verification code.",

  input: "email",
  inputValue: EMAIL_RE.test(startEmail) ? startEmail : "",
  inputPlaceholder: "you@example.com",

  inputAttributes: {
    autocomplete: "email",
    "aria-label": "Email",
  },

  validationMessage: "Enter a valid email address",

  showCancelButton: true,
  reverseButtons: true,

  confirmButtonText: "Send code",
  cancelButtonText: "Back to login",

  showLoaderOnConfirm: true,
  allowOutsideClick: () => !Swal.isLoading(),

  preConfirm: async (value) => {
    try {
      return await requestPasswordReset(value.trim());
    } catch (err) {
      Swal.showValidationMessage(esc(err.message));
      return false;
    }
  },
});

  if (!first.isConfirmed) return null;

  let reset = first.value;

  const second = await codeDialog({
    title: "Choose a new password",
    html:
      `<p>If <b>${esc(reset.email)}</b> has an account, a 6-digit code is on its way.</p>` +
      CODE_INPUT +
      `<input id="otp-pw" class="swal2-input otp-pw" type="password" autocomplete="new-password" maxlength="100" placeholder="New password" aria-label="New password">` +
      `<input id="otp-pw2" class="swal2-input otp-pw" type="password" autocomplete="new-password" maxlength="100" placeholder="Type it again" aria-label="Type the new password again">` +
      `<p class="otp-note" id="otp-status">At least 8 characters, with a letter and a number.</p>` +
      devNote(reset.devMail),
    confirmButtonText: "Change password",
    cancelButtonText: "Cancel",
    resendIn: reset.resendIn,
    resend: async () => {
      reset = await requestPasswordReset(reset.email);
      return reset.resendIn;
    },
    onSubmit: async () => {
      const code = readCode();
      if (!code) return false;

      const password = field("otp-pw").value;
      if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        Swal.showValidationMessage("Use at least 8 characters, with a letter and a number");
        return false;
      }
      if (password !== field("otp-pw2").value) {
        Swal.showValidationMessage("Passwords do not match");
        return false;
      }
      return resetPassword(reset.resetId, code, password);
    },
  });

  if (!second.isConfirmed) return null;

  await notifySuccess("Log in with your new password. Other devices were logged out.", "Password changed");
  return reset.email;
}
