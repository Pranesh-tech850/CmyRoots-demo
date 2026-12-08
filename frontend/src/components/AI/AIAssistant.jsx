import React, { useState, useEffect, useRef } from "react";

import {
    Bot,
    X,
    Send,
    Loader2,
    MessageCircle
} from "lucide-react";

import ConnectionPath from "./ConnectionPath";
import { sendAIMessage } from "./aiApi";
import "./AIAssistant.css";

export default function AIAssistant() {

    const [isOpen, setIsOpen] = useState(false);
    const [input, setInput] = useState("");
    const [loading, setLoading] = useState(false);

    const [messages, setMessages] = useState([
        {
            role: "assistant",
            content: "Hello! I am your cMyRoots AI assistant. Ask me anything about your family relationships.",
            connections: []
        }
    ]);

    const messagesEndRef = useRef(null);
    const requestRef = useRef(null);

    const suggestions = [
        "Who is my father?",
        "Who is my mother?",
        "Show my family members",
        "How many family members do I have?"
    ];

    // Automatically scroll to the latest message
    useEffect(() => {
        if (isOpen) {
            messagesEndRef.current?.scrollIntoView({
                behavior: "smooth"
            });
        }
    }, [messages, loading, isOpen]);

    // Cancel pending requests when component unmounts
    useEffect(() => {
        return () => {
            requestRef.current?.abort();
        };
    }, []);

    async function handleSend(text = input) {

        const message = text.trim();

        if (!message || message.length > 500 || requestRef.current) {
            return;
        }

        const controller = new AbortController();
        requestRef.current = controller;

        // Add user's question to chat
        setMessages(prev => [
            ...prev,
            {
                role: "user",
                content: message
            }
        ]);

        setInput("");
        setLoading(true);

        try {

            // Send question to backend
            const response = await sendAIMessage(
                message,
                controller.signal
            );

            if (controller.signal.aborted) return;

            // Add assistant response with connection details
            setMessages(prev => [
                ...prev,
                {
                    role: "assistant",
                    content: response.answer,
                    connections: Array.isArray(response.connections)
                        ? response.connections
                        : []
                }
            ]);

        } catch (error) {

            if (controller.signal.aborted) return;

            setMessages(prev => [
                ...prev,
                {
                    role: "assistant",
                    content: error.message ||
                        "Something went wrong. Please try again.",
                    connections: []
                }
            ]);

        } finally {

            if (requestRef.current === controller) {

                requestRef.current = null;

                if (!controller.signal.aborted) {
                    setLoading(false);
                }
            }
        }
    }

    function handleSubmit(event) {
        event.preventDefault();
        handleSend();
    }

    return (

        <div className="cmr-ai-container">

            {!isOpen && (
                <button
                    className="cmr-ai-launcher"
                    onClick={() => setIsOpen(true)}
                    aria-label="Open family AI assistant"
                    title="Ask cMyRoots AI"
                >
                    <Bot size={28} />
                </button>
            )}

            {isOpen && (

                <section
                    className="cmr-ai-panel"
                    aria-label="Family AI assistant"
                >

                    {/* Header */}

                    <div className="cmr-ai-header">

                        <div className="cmr-ai-avatar">
                            <Bot size={25} />
                        </div>

                        <div className="cmr-ai-heading">
                            <h3>cMyRoots AI</h3>
                            <span>Your family assistant</span>
                        </div>

                        <button
                            className="cmr-ai-close"
                            onClick={() => setIsOpen(false)}
                            aria-label="Close assistant"
                        >
                            <X size={22} />
                        </button>

                    </div>

                    {/* Chat messages */}

                    <div
                        className="cmr-ai-messages"
                        role="log"
                        aria-live="polite"
                    >

                        {messages.map((message, index) => (

                            <div
                                key={index}
                                className={`cmr-ai-message ${message.role}`}
                            >

                                {message.role === "assistant" && (
                                    <div className="cmr-ai-message-avatar">
                                        <Bot size={18} />
                                    </div>
                                )}

                                <div className="cmr-ai-bubble">

                                    <div>{message.content}</div>

                                    {message.role === "assistant" && (
                                        <ConnectionPath
                                            connections={
                                                message.connections || []
                                            }
                                        />
                                    )}

                                </div>

                            </div>

                        ))}

                        {/* Suggested questions */}

                        {messages.length === 1 && (

                            <div className="cmr-ai-suggestions">

                                <p>
                                    <MessageCircle size={14} />
                                    Try asking
                                </p>

                                {suggestions.map(question => (

                                    <button
                                        key={question}
                                        disabled={loading}
                                        onClick={() => handleSend(question)}
                                    >
                                        {question}
                                    </button>

                                ))}

                            </div>

                        )}

                        {/* Loading indicator */}

                        {loading && (

                            <div className="cmr-ai-message assistant">

                                <div className="cmr-ai-message-avatar">
                                    <Bot size={18} />
                                </div>

                                <div className="cmr-ai-bubble cmr-ai-loading">

                                    <Loader2
                                        size={16}
                                        className="cmr-ai-spinner"
                                    />

                                    Thinking...

                                </div>

                            </div>

                        )}

                        <div ref={messagesEndRef} />

                    </div>

                    {/* Message input */}

                    <form
                        className="cmr-ai-input-area"
                        onSubmit={handleSubmit}
                    >

                        <input
                            type="text"
                            value={input}
                            onChange={event => setInput(event.target.value)}
                            placeholder="Ask about your family..."
                            aria-label="Your family question"
                            maxLength={500}
                            autoComplete="off"
                        />

                        <button
                            type="submit"
                            className="cmr-ai-send"
                            disabled={!input.trim() || loading}
                            aria-label="Send message"
                        >
                            <Send size={19} />
                        </button>

                    </form>

                    <div className="cmr-ai-footer">
                        Powered by cMyRoots relationship engine
                    </div>

                </section>

            )}

        </div>
    );
}