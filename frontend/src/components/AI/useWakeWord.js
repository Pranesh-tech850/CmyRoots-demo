// "Hey cMyRoots" wake word, using the browser's Web Speech API.
//
// - Only runs when `enabled` is true (the user turns it on; it is off by default).
// - Only listens while the tab is visible. Browsers cannot listen in the background.
// - Pauses while the normal mic is in use, while an answer is loading or being read aloud.
// - Calls onWake(command) when the wake phrase is heard. `command` is anything said
//   after it ("hey cmyroots who is my father" -> "who is my father"), or "".

import { useEffect, useRef, useState } from "react";

const SpeechRecognition =
    typeof window !== "undefined"
        ? window.SpeechRecognition || window.webkitSpeechRecognition
        : undefined;

// Speech engines hear "cMyRoots" in many ways: "c my roots", "see my roots", "sea my root", "cmyroots"
const WAKE_PATTERN =
    /\b(hey|hi|hai|ok|okay|hello)\s+(c|see|sea|si|she|cm|cee)?\s*-?\s*(my|mai|me)\s*(roots?|routes?|ruts?)\b/i;
const WAKE_PATTERN_JOINED = /\b(hey|hi|hai|ok|okay|hello)\s+(c?my\s?roots?|cmyroots?)\b/i;

function findWake(transcript) {
    const text = String(transcript || "").toLowerCase().replace(/[^\p{L}\s-]/gu, " ").replace(/\s+/g, " ");
    const match = text.match(WAKE_PATTERN) || text.match(WAKE_PATTERN_JOINED);
    if (!match) return null;
    return text.slice(match.index + match[0].length).trim();
}

export default function useWakeWord({ enabled, paused, lang = "en-IN", onWake }) {

    const supported = Boolean(SpeechRecognition);

    const [active, setActive] = useState(false);
    const [error, setError] = useState("");
    const [round, setRound] = useState(0); // bumps after each wake so listening resumes

    const onWakeRef = useRef(onWake);
    useEffect(() => { onWakeRef.current = onWake; }, [onWake]);

    useEffect(() => {

        if (!supported || !enabled || paused) {
            setActive(false);
            return undefined;
        }

        let recognition = null;
        let stopped = false;
        let restartTimer = null;
        let failures = 0;

        const start = () => {
            if (stopped || document.visibilityState !== "visible") return;

            recognition = new SpeechRecognition();
            recognition.lang = lang;
            recognition.continuous = true;
            recognition.interimResults = true;
            recognition.maxAlternatives = 3;

            recognition.onstart = () => {
                setActive(true);
                setError("");
            };

            recognition.onresult = (event) => {
                for (let i = event.resultIndex; i < event.results.length; i++) {
                    const result = event.results[i];

                    for (let j = 0; j < result.length; j++) {
                        const command = findWake(result[j].transcript);
                        console.log(result[j].transcript);
                        if (command === null) continue;

                        // Wait for the final result if the user is still speaking a command
                        if (!result.isFinal && command) return;

                        failures = 0;
                        stopped = true;
                        recognition.abort();
                        setActive(false);
                        onWakeRef.current?.(command.slice(0, 500));
                        setRound(r => r + 1);
                        return;
                    }
                }
            };

            recognition.onerror = (event) => {
                if (event.error === "not-allowed" || event.error === "service-not-allowed") {
                    stopped = true;
                    setError("Microphone permission was denied, so \"Hey cMyRoots\" is off.");
                } else if (event.error !== "no-speech" && event.error !== "aborted") {
                    failures += 1;
                }
            };

            // Browsers stop continuous listening after a while: restart it,
            // slowing down if it keeps failing (e.g. no internet).
            recognition.onend = () => {
                setActive(false);
                if (stopped) return;
                const delay = Math.min(30000, 300 * 2 ** Math.min(failures, 7));
                restartTimer = setTimeout(start, delay);
            };

            try {
                recognition.start();
            } catch {
                restartTimer = setTimeout(start, 1000);
            }
        };

        const onVisibility = () => {
            if (document.visibilityState === "visible") {
                if (!recognition && !stopped) start();
            } else {
                clearTimeout(restartTimer);
                recognition?.abort();
                recognition = null;
            }
        };

        document.addEventListener("visibilitychange", onVisibility);
        start();

        return () => {
            stopped = true;
            clearTimeout(restartTimer);
            document.removeEventListener("visibilitychange", onVisibility);
            recognition?.abort();
            setActive(false);
        };

    }, [supported, enabled, paused, lang, round]);

    return { supported, active, error };
}