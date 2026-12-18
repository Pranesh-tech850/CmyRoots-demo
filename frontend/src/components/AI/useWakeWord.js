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

// Speech engines hear "cMyRoots" in many ways ("see my routes", "c my roots",
// "semi roots", "CMY roots"...). wakePhrase.js understands all of them.
import { findWake } from "./wakePhrase";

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
            recognition.maxAlternatives = 5; // more guesses = better chance one of them is the wake phrase

            recognition.onstart = () => {
                setActive(true);
                setError("");
            };

            // Remember the last few finished phrases, so "hey" ... "see my roots"
            // said with a small pause (two separate results) still counts.
            let recent = "";

            recognition.onresult = (event) => {
                failures = 0; // the speech service is working again

                for (let i = event.resultIndex; i < event.results.length; i++) {
                    const result = event.results[i];

                    for (let j = 0; j < result.length; j++) {
                        const heard = result[j].transcript;
                        if (import.meta.env.DEV && j === 0) console.debug("[wake] heard:", heard, result.isFinal ? "(final)" : "");

                        // Check this phrase alone, and joined to the phrase just before it
                        let command = findWake(heard);
                        if (command === null && recent) command = findWake(`${recent} ${heard}`);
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

                    if (result.isFinal) {
                        // keep only the last few words
                        recent = `${recent} ${result[0].transcript}`.trim().split(/\s+/).slice(-6).join(" ");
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
                // Restart almost at once so the next "Hey cMyRoots" isn't cut off;
                // wait longer only while the speech service keeps failing (e.g. no internet)
                const delay = failures ? Math.min(10000, 500 * 2 ** Math.min(failures, 5)) : 100;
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