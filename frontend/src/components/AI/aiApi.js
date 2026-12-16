const API_URL = (
    import.meta.env.VITE_API_URL ||
    "http://localhost:4000"
).replace(/\/+$/, "");

async function postJSON(path, body, signal) {

    const response = await fetch(`${API_URL}${path}`, {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify(body),
        signal
    });

    // A proxy or server crash can return HTML instead of JSON
    let data = {};
    try {
        data = await response.json();
    } catch {
        data = {};
    }

    if (response.status === 401) {
        throw new Error("Please log in again.");
    }

    if (response.status === 429) {
        throw new Error("Too many questions. Please try again in a minute.");
    }

    if (!response.ok || !data.success) {
        // Shows the real server error in the browser console
        console.error("AI server error:", response.status, data);
        throw new Error(data.error || "Unable to process your question.");
    }

    return data;
}

/**
 * Ask the assistant. `draft` is the open relationship-request card (if any),
 * so replies like "ravi at gmail dot com" can fill it in.
 */
export async function sendAIMessage(message, signal, draft = null) {
    return postJSON("/api/ai/chat", draft ? { message, draft } : { message }, signal);
}

/** Send a relationship request the user has confirmed. */
export async function confirmAIAction(action) {
    return postJSON("/api/ai/action", { action });
}