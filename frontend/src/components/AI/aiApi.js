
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
        console.error("AI server error:", response.status, data);
        throw new Error(data.error || "Unable to process your question.");
    }

    return data;
}


// Send AI question
export async function sendAIMessage(message, signal, draft = null) {

    return postJSON(
        "/api/ai/chat",
        draft ? { message, draft } : { message },
        signal
    );
}


// Confirm relationship request
export async function confirmAIAction(action) {

    return postJSON("/api/ai/action", { action });
}


// Retrieve AI chat history
export async function getAiHistory(signal) {

    const response = await fetch(`${API_URL}/api/ai/history`, {
        method: "GET",
        credentials: "include",
        signal
    });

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
        throw new Error("Too many requests. Please try again in a minute.");
    }

    if (!response.ok || !data.success) {
        console.error("AI history error:", response.status, data);
        throw new Error(data.error || "Unable to load AI chat history.");
    }

    return data.messages;
}
