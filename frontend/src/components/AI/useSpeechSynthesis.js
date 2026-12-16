// Voice output using the browser's speechSynthesis API.

import { useCallback, useEffect, useState } from "react";

const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;

// Prefer a voice for the requested language (e.g. "ta-IN"), then any voice
// for the same base language ("ta"), then the browser default.
function pickVoice(lang) {
    const voices = synth?.getVoices() || [];
    const base = lang.split("-")[0];
    return (
        voices.find(v => v.lang === lang) ||
        voices.find(v => v.lang?.startsWith(base)) ||
        null
    );
}

// Make text sound natural when read aloud
function toSpeech(text) {
    return String(text || "")
        .replace(/→/g, ", then ")
        .replace(/[()"]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 1000);
}

export default function useSpeechSynthesis({ lang = "en-IN", rate = 1 } = {}) {

    const supported = Boolean(synth);
    const [speaking, setSpeaking] = useState(false);

    const cancel = useCallback(() => {
        if (!supported) return;
        synth.cancel();
        setSpeaking(false);
    }, [supported]);

    const speak = useCallback((text) => {

        if (!supported) return;

        const clean = toSpeech(text);
        if (!clean) return;

        synth.cancel();

        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = lang;
        utterance.rate = rate;

        const voice = pickVoice(lang);
        if (voice) utterance.voice = voice;

        utterance.onstart = () => setSpeaking(true);
        utterance.onend = () => setSpeaking(false);
        utterance.onerror = () => setSpeaking(false);

        synth.speak(utterance);
    }, [supported, lang, rate]);

    // Voices load asynchronously in some browsers
    useEffect(() => {
        if (!supported) return undefined;
        const load = () => synth.getVoices();
        load();
        synth.addEventListener?.("voiceschanged", load);
        return () => {
            synth.removeEventListener?.("voiceschanged", load);
            synth.cancel();
        };
    }, [supported]);

    return { supported, speaking, speak, cancel };
}