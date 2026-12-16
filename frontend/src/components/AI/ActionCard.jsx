import React from "react";
import { UserPlus, Send, X, Loader2 } from "lucide-react";

export const REQUEST_RELATIONS = [
    "Father", "Mother", "Brother", "Sister", "Son", "Daughter", "Husband", "Wife", "Spouse"
];

const isEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || "").trim());

export function isActionComplete(action) {
    if (!action || !REQUEST_RELATIONS.includes(action.relation)) return false;
    if (action.existingMember) return Boolean(action.toName);
    return Boolean(String(action.toName || "").trim()) && isEmail(action.toEmail);
}

/**
 * Confirmation card for a relationship request prepared by the assistant.
 * Nothing is sent until the user presses Send (or says "yes").
 */
export default function ActionCard({ action, busy, onChange, onSend, onCancel }) {

    const complete = isActionComplete(action);

    const update = (field, value) => {
        const next = { ...action, [field]: value };
        // A typed name or email means a person to invite by email
        if (field === "toName" || field === "toEmail") next.existingMember = false;
        onChange(next);
    };

    return (
        <div className="cmr-ai-action-card" role="group" aria-label="Relationship request to confirm">

            <div className="cmr-ai-action-title">
                <UserPlus size={16} />
                <span>Relationship request</span>
            </div>

            {action.subjectName && (
                <div className="cmr-ai-action-subject">
                    New person will be added as <strong>{action.subjectName}'s</strong> relative
                </div>
            )}

            <label className="cmr-ai-action-field">
                <span>Relation</span>
                <select
                    value={action.relation || ""}
                    onChange={(e) => update("relation", e.target.value || null)}
                    disabled={busy}
                    className={!action.relation ? "missing" : ""}
                >
                    <option value="">Choose…</option>
                    {REQUEST_RELATIONS.map((r) => (
                        <option key={r} value={r}>{r}</option>
                    ))}
                </select>
            </label>

            <label className="cmr-ai-action-field">
                <span>Name</span>
                <input
                    type="text"
                    value={action.toName || ""}
                    onChange={(e) => update("toName", e.target.value.slice(0, 60))}
                    placeholder="Full name"
                    disabled={busy}
                    className={!String(action.toName || "").trim() ? "missing" : ""}
                />
            </label>

            {action.existingMember ? (
                <div className="cmr-ai-action-note">
                    Already on cMyRoots, so the request goes to their account.
                </div>
            ) : (
                <label className="cmr-ai-action-field">
                    <span>Email</span>
                    <input
                        type="email"
                        value={action.toEmail || ""}
                        onChange={(e) => update("toEmail", e.target.value.trim().slice(0, 120))}
                        placeholder="name@example.com"
                        disabled={busy}
                        className={!isEmail(action.toEmail) ? "missing" : ""}
                    />
                </label>
            )}

            <div className="cmr-ai-action-buttons">
                <button
                    type="button"
                    className="cmr-ai-action-send"
                    onClick={onSend}
                    disabled={!complete || busy}
                >
                    {busy ? <Loader2 size={15} className="cmr-ai-spinner" /> : <Send size={15} />}
                    Send request
                </button>

                <button
                    type="button"
                    className="cmr-ai-action-cancel"
                    onClick={onCancel}
                    disabled={busy}
                >
                    <X size={15} />
                    Cancel
                </button>
            </div>

            <div className="cmr-ai-action-hint">
                {complete
                    ? "Check the details, then press Send or say \"yes\"."
                    : "Fill in the missing details here, or just say them."}
            </div>

        </div>
    );
}