// Voice input using the browser's Web Speech API.
// Not every browser supports it: check `supported` and hide the mic button if false.

import { useCallback, useEffect, useRef, useState } from "react";
import { cleanTranscript } from "./wakePhrase";

const SpeechRecognition =
    typeof window !== "undefined"
        ? window.SpeechRecognition || window.webkitSpeechRecognition
        : undefined;

const ERRORS = {
    "not-allowed": "Microphone permission was denied.",
    "service-not-allowed": "Microphone permission was denied.",
    "no-speech": "I didn't hear anything. Please try again.",
    "audio-capture": "No microphone was found.",
    network: "Voice recognition needs an internet connection."
};

/**
 * @param {object}   options
 * @param {string}   options.lang      e.g. "en-IN" or "ta-IN"
 * @param {function} options.onResult  called with the final transcript
 */
export default function useSpeechRecognition({ lang = "en-IN", onResult } = {}) {

    const supported = Boolean(SpeechRecognition);

    const [listening, setListening] = useState(false);
    const [transcript, setTranscript] = useState("");
    const [error, setError] = useState("");

    const recognitionRef = useRef(null);
    const onResultRef = useRef(onResult);

    useEffect(() => {
        onResultRef.current = onResult;
    }, [onResult]);

    const stop = useCallback(() => {
        recognitionRef.current?.stop();
    }, []);

    const start = useCallback(() => {

        if (!supported || recognitionRef.current) return;

        const recognition = new SpeechRecognition();
        recognition.lang = lang;
        recognition.interimResults = true;
        recognition.continuous = false;
        recognition.maxAlternatives = 1;

        let finalText = "";

        recognition.onstart = () => {
            setError("");
            setTranscript("");
            setListening(true);
        };

        recognition.onresult = (event) => {
            let interim = "";
            for (let i = event.resultIndex; i < event.results.length; i++) {
                const text = event.results[i][0].transcript;
                if (event.results[i].isFinal) finalText += text;
                else interim += text;
            }
            setTranscript(cleanTranscript(finalText + interim));
        };

        recognition.onerror = (event) => {
            if (event.error !== "aborted") {
                setError(ERRORS[event.error] || "Voice input failed. Please type your question.");
            }
        };

        recognition.onend = () => {
            setListening(false);
            recognitionRef.current = null;
            const text = cleanTranscript(finalText);
            if (text) onResultRef.current?.(text.slice(0, 500));
        };

        recognitionRef.current = recognition;

        try {
            recognition.start();
        } catch {
            recognitionRef.current = null;
            setError("Voice input could not start. Please try again.");
        }
    }, [supported, lang]);

    // Stop listening when the component unmounts
    useEffect(() => () => recognitionRef.current?.abort(), []);

    return { supported, listening, transcript, error, start, stop };
}