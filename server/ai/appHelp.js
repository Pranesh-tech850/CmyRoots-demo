// server/ai/appHelp.js
// "How do I use the app?" questions.
//
//  1. HELP_FAQ answers the common questions locally (instant, free, always accurate).
//  2. Other help questions go to Gemini, which may ONLY use HELP_GUIDE below,
//     so it cannot invent buttons or features the app does not have.
//
// Keep HELP_GUIDE in sync with the UI whenever you change a screen.

const { editDistance } = require("./textNormalizer");

const HELP_GUIDE = `
cMyRoots app guide (the only source of truth for help answers)

LEFT MENU: Dashboard, Tree, Messages, Members, Settings. Log out is in the top bar menu.

ACCOUNT
- Sign up with your name, email, gender and password. Log in with your name or email and password.
- If someone invited you by email, sign up with that same email address, then accept the invitation.

FAMILY TREE PAGE (left menu > Tree)
- You appear on the tree with the label "Me".
- Empty circles that say "Add person" with a relation under them (Father, Mother, Brother, Son, Daughter...)
  are quick-add slots. Click one, enter the person's full name and email address, and press Add.
- Buttons at the top of the tree: "Add Relation", "Add Relative", "View Profile". When a person is selected
  there is also a "Remove" button.
- "Add Relative": first click a person on the tree to select them, then press "Add Relative" to add a new
  relative to THAT person. Example: select your father, then add his Father to add your grandfather.
  Choose the relationship, enter the full name and the email address (required for invitations).
- Relationship options: Father, Mother, Brother, Sister, Husband, Wife, Spouse, Son, Daughter,
  Grandfather, Grandmother.
- Grandfather / Grandmother: you must add a parent first. If you have two parents you choose
  "Through which parent?".
- "Add Relation": use this when the person is ALREADY on the tree but not linked to you. Select that person
  (not yourself), press "Add Relation", choose "<name> is my ...", and send. This sends them a
  "Relationship Request" to confirm.
- "View Profile": select a person and press it to see their profile.
- "Remove": select a person and press Remove to remove your direct relationship with them (you are asked
  to confirm first).

INVITATIONS AND REQUESTS
- Adding a relative sends an invitation email. The relationship becomes confirmed only after the other
  person accepts.
- The person can accept or reject from the link in the email, or from the "Relationship Request" popup
  after logging in.
- Invitations expire after 7 days. Your pending outgoing requests are shown on the dashboard, where you can
  cancel them.
- Pending requests are not confirmed relationships.

SUGGESTED CONNECTIONS
- Relatives of your family members (for example your father's father) appear under "Suggested Connections".
- Press "Accept" to add them to your tree or "Ignore" to hide the suggestion.

PROFILE (left menu > Settings > My Profile)
- Create or edit your profile: date of birth, gender, place of birth, current city, occupation and
  passing information (date and place of passing) for relatives who have passed away.

MESSAGES (left menu > Messages)
- Chat with your family members, send images, and create a group chat with "New group".
- You can delete your own messages and leave a group.

MEMBERS (left menu > Members)
- Shows your family members and who is online.

AI ASSISTANT (round button at the bottom right)
- Ask about your family: "Who is my grandfather?", "Who is my sister's son?", "How is Ravi related to me?",
  "Show my family members". English, Tamil and Tanglish work, and spelling mistakes are understood.
- Press the microphone to ask by voice. The speaker button reads answers aloud. Choose English or Tamil
  at the top of the assistant.
- The assistant only uses confirmed relationships. Answers marked "likely" are not confirmed yet.
`;

// Common questions answered locally. `keys`: every group must match at least one word.
const HELP_FAQ = [
    {
        id: "create-tree",
        keys: [["create", "start", "make", "build", "begin", "setup", "set"], ["tree", "family"]],
        answer:
            "To build your family tree, open Tree from the left menu. You appear as \"Me\". " +
            "Click an empty \"Add person\" circle (for example Father or Mother), enter their full name and email, and press Add. " +
            "They get an email invitation, and the relationship is added once they accept. " +
            "Then select a relative and use \"Add Relative\" to keep growing the tree, for example select your father and add his father."
    },
    {
        id: "add-relative",
        keys: [["add", "insert", "include", "put", "invite"], ["relative", "member", "person", "father", "mother", "brother", "sister", "son", "daughter", "wife", "husband", "spouse", "someone", "people", "family"]],
        answer:
            "Open Tree. To add someone directly to you, click an empty \"Add person\" circle. " +
            "To add a relative to someone else, click that person first, then press \"Add Relative\". " +
            "Choose the relationship, enter their full name and email address, and press Add. " +
            "They get an invitation email and the link is confirmed when they accept."
    },
    {
        id: "add-grandparent",
        keys: [["add", "insert", "include", "put"], ["grandfather", "grandmother", "grandparent", "grandparents", "thatha", "paati"]],
        answer:
            "Add your parent first. Then on the Tree page, select your father or mother and press \"Add Relative\", " +
            "or choose Grandfather or Grandmother from the relationship list and pick \"Through which parent?\". " +
            "Enter the name and email and press Add."
    },
    {
        id: "link-existing",
        keys: [["connect", "link", "relation", "relationship", "request"], ["existing", "already", "tree", "send", "add", "person", "member"]],
        answer:
            "If the person is already on the tree but not linked to you, click them on the Tree page, press \"Add Relation\", " +
            "choose how they are related to you and send. They receive a Relationship Request to confirm."
    },
    {
        id: "accept-request",
        keys: [["accept", "approve", "confirm", "reject", "decline", "respond"], ["request", "invitation", "invite", "relationship", "relation"]],
        answer:
            "Open the link in the invitation email, or log in and answer the \"Relationship Request\" popup with Accept or Reject. " +
            "If you don't have an account yet, sign up with the same email address the invitation was sent to, then accept."
    },
    {
        id: "cancel-request",
        keys: [["cancel", "withdraw", "undo"], ["request", "invitation", "invite"]],
        answer:
            "Your pending outgoing requests are shown on the dashboard. Press cancel next to the request you want to withdraw. " +
            "Unanswered invitations also expire after 7 days."
    },
    {
        id: "remove",
        keys: [["remove", "delete", "unlink", "disconnect"], ["relative", "member", "person", "relation", "relationship", "someone", "tree", "father", "mother", "brother", "sister", "son", "daughter", "wife", "husband"]],
        answer:
            "On the Tree page, click the person, then press \"Remove\" and confirm. This removes your direct relationship with them."
    },
    {
        id: "suggestions",
        keys: [["suggestion", "suggestions", "suggested", "ignore"]],
        answer:
            "Suggested Connections shows relatives of your family members who are not in your tree yet, for example your father's father. " +
            "Press Accept to add them to your tree, or Ignore to hide the suggestion."
    },
    {
        id: "profile",
        keys: [["profile", "birth", "dob", "occupation", "city", "photo", "details"]],
        answer:
            "Go to Settings in the left menu and open My Profile. You can add or edit your date of birth, gender, place of birth, " +
            "current city and occupation. To see someone else's profile, select them on the Tree page and press \"View Profile\"."
    },
    {
        id: "messages",
        keys: [["message", "messages", "chat", "text", "group"]],
        answer:
            "Open Messages from the left menu, pick a family member and type your message. You can also send images, " +
            "and create a group chat with \"New group\"."
    },
    {
        id: "voice",
        keys: [["voice", "mic", "microphone", "speak", "talk", "tamil", "read", "aloud"]],
        answer:
            "In this assistant, press the microphone button and ask your question. Press the speaker button at the top to have answers read aloud, " +
            "and choose English or Tamil next to it."
    },
    {
        id: "assistant",
        keys: [["you", "assistant", "ai", "bot"], ["do", "help", "use", "ask", "work"]],
        answer:
            "I can tell you how anyone in your family is related to you, using only confirmed relationships. " +
            "Try \"Who is my grandfather?\", \"Who is my sister's son?\", \"How is Ravi related to me?\" or \"Show my family members\". " +
            "I can also explain how to use the app, like \"How do I add a relative?\""
    },
    {
        id: "logout",
        keys: [["logout", "log", "signout", "sign"], ["out", "logout", "signout"]],
        answer: "Open the menu in the top bar and press \"Log out\"."
    }
];

// Questions that are about using the app rather than about a relative
const HELP_START = /^(how (do|can|should|would|to|will) (i|we|you)?|how to|where (do|can) |can i |could i |is it possible|what (is|are|does) (the )?(use|meaning|suggest|suggestion|pending|request|invitation)|what can you do|help\b|explain how|tell me how|steps to|guide me|i want to (add|create|remove|delete|invite|change|edit|send))/;

const HELP_WORDS = /\b(create|add|invite|remove|delete|edit|change|update|accept|reject|cancel|request|invitation|suggestion|suggestions|profile|message|messages|chat|group|login|log in|logout|log out|sign up|signup|password|email|tree|app|use|work|works|voice|mic|microphone|settings|members)\b/;

function isHelpQuestion(text) {
    if (/^how (is|are|am|many)\b/.test(text)) return false;              // relationship / count questions
    if (/\b(related to me|relation with|connection path)\b/.test(text)) return false;
    return HELP_START.test(text) || /^(help|what can you do)$/.test(text) ||
        (/^(how|where|what|can|why)\b/.test(text) && HELP_WORDS.test(text) && /\b(i|my|me|we)\b/.test(text) && !/^(who|whom)\b/.test(text) && /\b(add|create|remove|delete|invite|accept|reject|cancel|edit|change|send|use|see|find)\b/.test(text));
}

// Word match that tolerates small spelling mistakes ("realtive", "craete")
function hasWord(words, options) {
    return options.some(option =>
        words.some(w => w === option || (w.length >= 5 && option.length >= 5 && editDistance(w, option) <= 1))
    );
}

/** Best local FAQ answer, or null when no FAQ entry clearly fits. */
function findHelpAnswer(text) {
    if (/^\s*(help|help me|help pls|help please|what can you do)\s*[?!.]*\s*$/i.test(String(text || ""))) {
        return HELP_FAQ.find(item => item.id === "assistant");
    }
    const words = String(text || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
    const scored = HELP_FAQ
        .filter(item => item.keys.every(group => hasWord(words, group)))
        .map(item => ({ item, score: item.keys.length }));
    if (!scored.length) return null;
    scored.sort((a, b) => b.score - a.score);
    return scored[0].item;
}

const GENERAL_HELP =
    "I can help with your family tree. Try \"How do I create my family tree?\", \"How do I add a relative?\", " +
    "\"How do I accept a request?\" or ask about a relative, like \"Who is my grandfather?\"";

module.exports = { HELP_GUIDE, HELP_FAQ, GENERAL_HELP, isHelpQuestion, findHelpAnswer };