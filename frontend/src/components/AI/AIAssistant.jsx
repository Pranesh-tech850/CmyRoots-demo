import React, { useState, useEffect, useRef, useCallback } from "react";

import {
    Bot,
    X,
    Send,
    Loader2,
    MessageCircle,
    Mic,
    MicOff,
    Volume2,
    VolumeX,
    Ear,
    EarOff
} from "lucide-react";

import ConnectionPath from "./ConnectionPath";
import ActionCard, { isActionComplete } from "./ActionCard";
import {
    sendAIMessage,
    confirmAIAction,
    getAiHistory
} from "./aiApi";
import useSpeechRecognition from "./useSpeechRecognition";
import useSpeechSynthesis from "./useSpeechSynthesis";
import useWakeWord from "./useWakeWord";
import { findWake } from "./wakePhrase";
import "./AIAssistant.css";

const LANGUAGES = [
    { value: "en-IN", label: "English" }
];

function readSetting(key, fallback) {
    try {
        const value = localStorage.getItem(key);
        return value === null ? fallback : JSON.parse(value);
    } catch {
        return fallback;
    }
}

function saveSetting(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        /* storage may be unavailable; the setting just isn't remembered */
    }
}

// Set to false before going live to hide the "source: local / gemini" label
const SHOW_SOURCE = true;

// Short voice/text replies to an open request card
const YES = /^(yes|yeah|yep|yup|ok|okay|confirm|send|send it|go ahead|do it|sure|sari|seri|aama|aamaa|haan|correct)\b[\s.!]*(please|pls)?[\s.!]*$/i;
const NO = /^(no|nope|cancel|cancel it|stop|don't send|dont send|venaam|vendam|vendaam|illa)\b[\s.!]*$/i;

// Reply when the user only says "Hey cMyRoots"
const WAKE_REPLY = "Hi! How can I help you?";

let nextId = 1;
const newId = () => nextId++;

export default function AIAssistant() {

    const [isOpen, setIsOpen] = useState(false);
    const [input, setInput] = useState("");
    const [loading, setLoading] = useState(false);
    const [historyLoading, setHistoryLoading] = useState(true);
    const [historyError, setHistoryError] = useState("");
    const [lang, setLang] = useState(() => readSetting("cmr-ai-lang", "en-IN"));
    const [speakReplies, setSpeakReplies] = useState(() => readSetting("cmr-ai-speak", false));
    // "Hey cMyRoots" is ON by default; the ear button turns it off (remembered per browser)
    const [wakeEnabled, setWakeEnabled] = useState(() => readSetting("cmr-ai-wake-on", true));
    const [micStarting, setMicStarting] = useState(false);

    // Relationship request card waiting for confirmation: { messageId, action }
    const [pending, setPending] = useState(null);
    const [actionBusy, setActionBusy] = useState(false);
    const pendingRef = useRef(null);
    useEffect(() => { pendingRef.current = pending; }, [pending]);

    const [messages, setMessages] = useState([
        {
            id: newId(),
            welcome: true,
            role: "assistant",
            content: "Hello! I am your cMyRoots AI assistant. Ask me anything about your family relationships, by typing or with the microphone.",
            connections: []
        }
    ]);

    const messagesEndRef = useRef(null);
    const requestRef = useRef(null);

    const speech = useSpeechSynthesis({ lang });

    const suggestions = [
        "Who is my father?",
        "Who is my grandfather?",
        "Add my brother",
        "Who are all in my suggestions?",  
        "How do I create my family tree?"
    ];

    useEffect(() => saveSetting("cmr-ai-lang", lang), [lang]);
    useEffect(() => saveSetting("cmr-ai-speak", speakReplies), [speakReplies]);
    useEffect(() => saveSetting("cmr-ai-wake-on", wakeEnabled), [wakeEnabled]);

    // Automatically scroll to the latest message

    useEffect(() => {

    const controller = new AbortController();

    async function loadHistory() {

        try {

            setHistoryLoading(true);
            setHistoryError("");

            const history = await getAiHistory(
                controller.signal
            );

            if (controller.signal.aborted) return;

            if (Array.isArray(history) && history.length > 0) {

                const formattedMessages = history.map(item => ({
                    id: `history-${item.id}`,
                    role: item.role,
                    content: item.content,
                    connections: item.metadata?.connections || [],
                    source: item.metadata?.source || null
                }));

                setMessages(formattedMessages);
            }

        } catch (error) {

            if (controller.signal.aborted) return;

            console.error("History loading failed:", error);

            setHistoryError(
                error.message || "Unable to load chat history."
            );

        } finally {

            if (!controller.signal.aborted) {
                setHistoryLoading(false);
            }
        }
    }

    loadHistory();

    return () => controller.abort();

}, []);
    useEffect(() => {
        if (isOpen) {
            messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
        }
    }, [messages, loading, isOpen]);

    // Cancel pending requests when component unmounts
    useEffect(() => {
        return () => {
            requestRef.current?.abort();
        };
    }, []);

    const addAssistantMessage = useCallback((content, connections = [], { speak = true, source = null, action = null } = {}) => {
        const id = newId();
        setMessages(prev => [
            ...prev,
            { id, role: "assistant", content, connections, source }
        ]);
        // A new request card replaces any older one
        if (action) setPending({ messageId: id, action });
        if (speak && speakReplies) speech.speak(content);
    }, [speakReplies, speech]);

    const addUserMessage = useCallback((content) => {
        setMessages(prev => [...prev, { id: newId(), role: "user", content }]);
    }, []);

    // Send the request on the card (only after "Send" or "yes")
    const confirmPending = useCallback(async () => {
        const current = pendingRef.current;
        if (!current || actionBusy) return;

        if (!isActionComplete(current.action)) {
            addAssistantMessage("Some details are still missing. Please fill them in on the card or say them.");
            return;
        }

        setActionBusy(true);
        try {
            const result = await confirmAIAction(current.action);
            setPending(null);
            addAssistantMessage(result.answer, [], { source: "local" });
        } catch (error) {
            // Keep the card open so the user can fix the details and try again
            addAssistantMessage(error.message || "The request could not be sent.");
        } finally {
            setActionBusy(false);
        }
    }, [actionBusy, addAssistantMessage]);

    const cancelPending = useCallback(() => {
        if (!pendingRef.current) return;
        setPending(null);
        addAssistantMessage("Okay, I cancelled it. No request was sent.");
    }, [addAssistantMessage]);

    const handleSend = useCallback(async (text) => {

        let message = String(text || "").trim();

       if (
    !message ||
    message.length > 500 ||
    requestRef.current ||
    historyLoading
) {
    return;
}

        speech.cancel();
        console.log(speech.voiceName);

        // "Hey cMyRoots" typed or spoken in front of a question: keep only the question.
        // On its own it gets the friendly reply without asking the server.
        const afterWake = findWake(message);
        if (afterWake !== null) {
            addUserMessage(message);
            setInput("");
            if (!afterWake) {
                addAssistantMessage(WAKE_REPLY, [], { source: "local" });
                return;
            }
            message = afterWake;
        } else {
            addUserMessage(message);
        }

        // "yes" / "cancel" while a request card is open
        if (pendingRef.current && YES.test(message)) {
            setInput("");
            confirmPending();
            return;
        }
        if (pendingRef.current && NO.test(message)) {
            setInput("");
            cancelPending();
            return;
        }

        const controller = new AbortController();
        requestRef.current = controller;

        setInput("");
        setLoading(true);

        try {
            const response = await sendAIMessage(
                message,
                controller.signal,
                pendingRef.current?.action || null
            );

            if (controller.signal.aborted) return;

            addAssistantMessage(
                response.answer,
                Array.isArray(response.connections) ? response.connections : [],
                { source: response.source || null, action: response.action || null }
            );

        } catch (error) {

            if (controller.signal.aborted) return;

            addAssistantMessage(
                error.message || "Something went wrong. Please try again.",
                []
            );

        } finally {
            if (requestRef.current === controller) {
                requestRef.current = null;
                if (!controller.signal.aborted) setLoading(false);
            }
        }
    }, [addAssistantMessage, addUserMessage, confirmPending, cancelPending, speech, historyLoading]);

    // Voice input sends the question as soon as the user stops speaking
    const voice = useSpeechRecognition({ lang, onResult: handleSend });

    // Only one speech recogniser can use the mic at a time: pause the wake word,
    // give it a moment to release the mic, then start normal voice input.
    const startMic = useCallback(() => {
        setMicStarting(true);
        setTimeout(() => voice.start(), 400);
        setTimeout(() => setMicStarting(false), 4000);
    }, [voice]);

    useEffect(() => {
        if (voice.listening) setMicStarting(false);
    }, [voice.listening]);

    // "Hey cMyRoots": opens the assistant and answers "Hi! How can I help you?",
    // then listens for the question. "Hey cMyRoots, who is my father?" asks it straight away.
    const handleWake = useCallback((command) => {
        if (historyLoading) return;
        setIsOpen(true);
        speech.cancel();

        if (command && command.split(/\s+/).length >= 2) {
            handleSend(command);
            return;
        }

        setMessages(prev => [...prev, { id: newId(), role: "assistant", content: WAKE_REPLY, connections: [] }]);

        // Start the mic once the greeting has been said (with a fallback in case
        // the browser blocks speech before the user has clicked on the page)
        let started = false;
        const listen = () => {
            if (started) return;
            started = true;
            clearTimeout(fallback);
            startMic();
        };
        setMicStarting(true); // keeps the wake word paused while greeting
        const fallback = setTimeout(listen, 4000);
        speech.speak(WAKE_REPLY, { onEnd: listen });
    }, [handleSend, speech, startMic, historyLoading]);

    const wake = useWakeWord({
        enabled: wakeEnabled,
        paused: voice.listening || micStarting || loading || historyLoading || speech.speaking,
        lang: "en-IN",
        onWake: handleWake
    });

    function toggleWake() {
        setWakeEnabled(value => !value);
    }

    function handleSubmit(event) {
        event.preventDefault();
        handleSend(input);
    }

    function toggleMic() {
        if (voice.listening) voice.stop();
        else {
            speech.cancel();
            if (wake.active) startMic();
            else voice.start();
        }
    }

    function toggleSpeaker() {
        if (speakReplies) speech.cancel();
        setSpeakReplies(value => !value);
    }

    function closePanel() {
        voice.stop();
        speech.cancel();
        setIsOpen(false);
    }

    return (

        <div className="cmr-ai-container">

            {!isOpen && (
                <button
                    className="cmr-ai-launcher"
                    onClick={() => setIsOpen(true)}
                    aria-label="Open family AI assistant"
                    title={wake.active ? "Say \"Hey cMyRoots\" or click to ask" : "Ask cMyRoots AI"}
                >
                    <Bot size={28} />
                    {wake.active && <span className="cmr-ai-wake-dot" aria-hidden="true" />}
                </button>
            )}

            {isOpen && (

                <section className="cmr-ai-panel" aria-label="Family AI assistant">

                    {/* Header */}

                    <div className="cmr-ai-header">

                        <div className="cmr-ai-avatar">
                            <Bot size={25} />
                        </div>

                        <div className="cmr-ai-heading">
                            <h3>cMyRoots AI</h3>
                            <span>Your family assistant</span>
                        </div>


                        {wake.supported && (
                            <button
                                className={`cmr-ai-icon-btn ${wakeEnabled ? "active" : ""}`}
                                onClick={toggleWake}
                                aria-pressed={wakeEnabled}
                                aria-label={wakeEnabled ? "Turn off Hey cMyRoots" : "Turn on Hey cMyRoots"}
                                title={wakeEnabled ? "\"Hey cMyRoots\" is on" : "Turn on \"Hey cMyRoots\""}
                            >
                                {wakeEnabled ? <Ear size={19} /> : <EarOff size={19} />}
                            </button>
                        )}

                        {speech.supported && (
                            <button
                                className={`cmr-ai-icon-btn ${speakReplies ? "active" : ""}`}
                                onClick={toggleSpeaker}
                                aria-pressed={speakReplies}
                                aria-label={speakReplies ? "Stop reading answers aloud" : "Read answers aloud"}
                                title={speakReplies ? "Voice replies on" : "Voice replies off"}
                            >
                                {speakReplies ? <Volume2 size={19} /> : <VolumeX size={19} />}
                            </button>
                        )}

                        <button
                            className="cmr-ai-close"
                            onClick={closePanel}
                            aria-label="Close assistant"
                        >
                            <X size={22} />
                        </button>

                    </div>

                    {/* Chat messages */}

                    <div className="cmr-ai-messages" role="log" aria-live="polite">

                        {historyLoading && (
                            <div className="cmr-ai-bubble cmr-ai-loading">
                                <Loader2 size={16} className="cmr-ai-spinner" />
                                Loading previous conversations...
                            </div>
                        )}

                        {historyError && (
                            <div className="cmr-ai-voice-error" role="alert">
                                {historyError}
                            </div>
                        )}

                        {messages.map(message => (

                            <div key={message.id} className={`cmr-ai-message ${message.role}`}>

                                {message.role === "assistant" && (
                                    <div className="cmr-ai-message-avatar">
                                        <Bot size={18} />
                                    </div>
                                )}

                                <div className="cmr-ai-bubble">

                                    <div>{message.content}</div>

                                    {SHOW_SOURCE && message.role === "assistant" && message.source && (
                                        <small
                                            className="cmr-ai-source"
                                            style={{
                                                display: "inline-block",
                                                marginTop: 6,
                                                padding: "1px 6px",
                                                borderRadius: 6,
                                                fontSize: 11,
                                                background: message.source === "gemini" ? "#eef2ff" : "#ecfdf5",
                                                color: message.source === "gemini" ? "#4338ca" : "#047857"
                                            }}
                                        >
                                           
                                        </small>
                                    )}

                                    {message.role === "assistant" && (
                                        <ConnectionPath connections={message.connections || []} />
                                    )}

                                    {pending && pending.messageId === message.id && (
                                        <ActionCard
                                            action={pending.action}
                                            busy={actionBusy}
                                            onChange={(action) => setPending(prev => prev && { ...prev, action })}
                                            onSend={confirmPending}
                                            onCancel={cancelPending}
                                        />
                                    )}

                                    {message.role === "assistant" && speech.supported && !message.welcome && (
                                        <button
                                            className="cmr-ai-replay"
                                            onClick={() => speech.speak(message.content)}
                                            aria-label="Read this answer aloud"
                                            title="Read aloud"
                                        >
                                            <Volume2 size={14} />
                                        </button>
                                    )}

                                </div>

                            </div>

                        ))}

                        {/* Suggested questions */}

                        {!historyLoading && messages.length === 1 && messages[0].welcome && (

                            <div className="cmr-ai-suggestions">

                                <p>
                                    <MessageCircle size={14} />
                                    Try asking
                                </p>

                                {suggestions.map(question => (
                                    <button
                                        key={question}
                                        disabled={loading || historyLoading}
                                        onClick={() => handleSend(question)}
                                    >
                                        {question}
                                    </button>
                                ))}

                            </div>

                        )}

                        {/* Live voice transcript */}

                        {voice.listening && (
                            <div className="cmr-ai-message user">
                                <div className="cmr-ai-bubble cmr-ai-listening">
                                    {voice.transcript || "Listening..."}
                                </div>
                            </div>
                        )}

                        {/* Loading indicator */}

                        {loading && (

                            <div className="cmr-ai-message assistant">

                                <div className="cmr-ai-message-avatar">
                                    <Bot size={18} />
                                </div>

                                <div className="cmr-ai-bubble cmr-ai-loading">
                                    <Loader2 size={16} className="cmr-ai-spinner" />
                                    Thinking...
                                </div>

                            </div>

                        )}

                        <div ref={messagesEndRef} />

                    </div>

                    {(voice.error || wake.error) && (
                        <div className="cmr-ai-voice-error" role="alert">
                            {voice.error || wake.error}
                        </div>
                    )}

                    {wakeEnabled && !wake.error && (
                        <div className="cmr-ai-wake-hint">
                            {wake.active
                                ? "Listening for \"Hey cMyRoots\"…"
                                : "\"Hey cMyRoots\" resumes when the assistant is free."}
                        </div>
                    )}

                    {/* Message input */}

                    <form className="cmr-ai-input-area" onSubmit={handleSubmit}>

                        {voice.supported && (
                            <button
                                type="button"
                                className={`cmr-ai-mic ${voice.listening ? "listening" : ""}`}
                                onClick={toggleMic}
                                disabled={loading || historyLoading}
                                aria-pressed={voice.listening}
                                aria-label={voice.listening ? "Stop listening" : "Ask by voice"}
                                title={voice.listening ? "Stop listening" : "Ask by voice"}
                            >
                                {voice.listening ? <MicOff size={19} /> : <Mic size={19} />}
                            </button>
                        )}

                        <input
                            type="text"
                            value={input}
                            onChange={event => setInput(event.target.value)}
                            placeholder={voice.listening ? "Listening..." : "Ask about your family..."}
                            aria-label="Your family question"
                            maxLength={500}
                            autoComplete="off"
                        />

                        <button
                            type="submit"
                            className="cmr-ai-send"
                            disabled={!input.trim() || loading || historyLoading}
                            aria-label="Send message"
                        >
                            <Send size={19} />
                        </button>

                    </form>

                    <div className="cmr-ai-footer">
                        Answers use only confirmed family relationships
                    </div>

                </section>

            )}

        </div>
    );
}



