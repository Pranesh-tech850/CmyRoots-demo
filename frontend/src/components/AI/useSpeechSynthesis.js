// Voice output using the browser's speechSynthesis API.
// Picks the most natural-sounding FEMALE voice the browser has for the language.

import { useCallback, useEffect, useRef, useState } from "react";

const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;

// Female voices shipped with Windows/Edge, macOS/iOS, Chrome and Android
const FEMALE_NAMES = [
    // English (India) first
    "neerja", "heera", "veena", "isha", "kalpana", "aditi", "raveena", "priya", "lekha",
    // Tamil
    "pallavi", "vani", "shruti",
    // Other English
    "aria", "jenny", "ava", "emma", "michelle", "ana", "sonia", "libby", "natasha", "clara",
    "zira", "hazel", "susan", "catherine", "linda", "heather",
    "samantha", "karen", "moira", "tessa", "fiona", "serena", "victoria", "allison",
    "female", "woman"
];

const MALE_NAMES = [
    "male", "ravi", "prabhat", "hemant", "rishi", "valluvar", "david", "mark", "guy", "ryan",
    "george", "james", "william", "eric", "brian", "christopher", "andrew", "roger", "steffan",
    "daniel", "alex", "fred", "tom", "aaron", "arthur", "gordon", "oliver", "thomas", "rocko",
    "grandpa", "reed", "eddy"
];

const hasName = (voiceName, list) => list.some(n => new RegExp(`\\b${n}\\b`, "i").test(voiceName));

function scoreVoice(voice, lang) {
    const name = voice.name || "";
    const vLang = (voice.lang || "").replace("_", "-");
    const base = lang.split("-")[0];
    let score = 0;

    if (vLang.toLowerCase() === lang.toLowerCase()) score += 100;
    else if (vLang.toLowerCase().startsWith(base)) score += 50;
    else return -Infinity;

    if (hasName(name, MALE_NAMES)) score -= 80;
    if (hasName(name, FEMALE_NAMES)) score += 100;
    if (/natural|neural|online|premium|enhanced|wavenet/i.test(name)) score += 30; // human-like voices
    if (/google/i.test(name)) score += 10;          // smoother than the old desktop voices
    if (/espeak|compact/i.test(name)) score -= 40;  // the very robotic ones
    return score;
}

function pickVoice(voices, lang) {
    let best = null;
    let bestScore = -Infinity;
    for (const voice of voices) {
        const score = scoreVoice(voice, lang);
        if (score > bestScore) { best = voice; bestScore = score; }
    }
    return best;
}

// Make text sound natural when read aloud
function toSpeech(text) {
    return String(text || "")
        .replace(/c\s?my\s?roots/gi, "See My Roots")   // not "C-M-Y roots"
        .replace(/\bAI\b/g, "A.I.")
        .replace(/→|->/g, ", then ")
        .replace(/[•*_#()"[\]{}]/g, " ")
        .replace(/\s*\n+\s*/g, ". ")
        .replace(/\s+/g, " ")
        .replace(/\.\s*\./g, ".")
        .trim()
        .slice(0, 1500);
}

// Short pieces sound smoother, and Chrome stops long utterances after ~15 seconds
function splitSentences(text) {
    const parts = text.match(/[^.!?।]+[.!?।]*/g) || [text];
    const chunks = [];
    let current = "";
    for (const part of parts) {
        const piece = part.trim();
        if (!piece) continue;
        if ((current + " " + piece).length > 180 && current) {
            chunks.push(current);
            current = piece;
        } else {
            current = current ? `${current} ${piece}` : piece;
        }
    }
    if (current) chunks.push(current);
    return chunks;
}

/**
 * @param {object} options
 * @param {string} options.lang   "en-IN" or "ta-IN"
 * @param {number} options.rate   0.95 is a calm, clear speaking speed
 * @param {number} options.pitch  slightly above 1 sounds warmer
 */
export default function useSpeechSynthesis({ lang = "en-IN", rate = 0.95, pitch = 1.05 } = {}) {

    const supported = Boolean(synth);
    const [speaking, setSpeaking] = useState(false);
    const [voices, setVoices] = useState(() => synth?.getVoices() || []);
    const runRef = useRef(0);

    const voice = pickVoice(voices, lang);

    const cancel = useCallback(() => {
        if (!supported) return;
        runRef.current += 1;
        synth.cancel();
        setSpeaking(false);
    }, [supported]);

    /**
     * speak(text, { onEnd }) — onEnd runs only if the whole text was read out
     * (not when it was cancelled).
     */
    const speak = useCallback((text, { onEnd } = {}) => {

        if (!supported) { onEnd?.(); return; }

        const chunks = splitSentences(toSpeech(text));
        if (!chunks.length) { onEnd?.(); return; }

        runRef.current += 1;
        const run = runRef.current;
        synth.cancel();
        synth.resume?.(); // Chrome sometimes gets stuck paused

        chunks.forEach((chunk, index) => {
            const utterance = new SpeechSynthesisUtterance(chunk);
            utterance.lang = voice?.lang || lang;
            utterance.rate = rate;
            utterance.pitch = pitch;
            if (voice) utterance.voice = voice;

            const last = index === chunks.length - 1;

            if (index === 0) utterance.onstart = () => run === runRef.current && setSpeaking(true);
            utterance.onend = () => {
                if (!last || run !== runRef.current) return;
                setSpeaking(false);
                onEnd?.();
            };
            utterance.onerror = () => {
                if (run !== runRef.current) return;
                setSpeaking(false);
                if (last) onEnd?.();
            };

            synth.speak(utterance);
        });
    }, [supported, voice, lang, rate, pitch]);

    // Voices load asynchronously in most browsers
    useEffect(() => {
        if (!supported) return undefined;
        const load = () => {
            const list = synth.getVoices();
            if (list.length) setVoices(list);
        };
        load();
        synth.addEventListener?.("voiceschanged", load);
        return () => {
            synth.removeEventListener?.("voiceschanged", load);
            synth.cancel();
        };
    }, [supported]);

    return { supported, speaking, speak, cancel, voiceName: voice?.name || "" };
}