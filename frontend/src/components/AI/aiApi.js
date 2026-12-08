const API_URL = (
    import.meta.env.VITE_API_URL ||
    "http://localhost:4000"
).replace(/\/+$/, "");

export async function sendAIMessage(message, signal) {

    const response = await fetch(`${API_URL}/api/ai/chat`, {

        method: "POST",

        credentials: "include",

        headers: {
            "Content-Type": "application/json"
        },

        body: JSON.stringify({
            message
        }),

        signal
    });

    const data = await response.json();

    if (response.status === 401) {
        throw new Error("Please log in again.");
    }

    if (response.status === 429) {
        throw new Error(
            "Too many questions. Please try again later."
        );
    }

    if (!response.ok || !data.success) {
        throw new Error(
            data.error || "Unable to process your question."
        );
    }

    return data;
}