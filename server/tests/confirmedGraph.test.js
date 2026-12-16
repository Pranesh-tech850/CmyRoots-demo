// Run with: npm test   (no database needed)
const test = require("node:test");
const assert = require("node:assert");
const { getUserRelationships } = require("../relationshipService");
const { detectIntent } = require("../ai/intentRouter");

const state = (persons, rels) => ({
  persons: Object.fromEntries(persons.map(([id, g]) => [id, { id, name: id, gender: g }])),
  relationships: rels.map(([type, a, b]) => ({ id: `${type}:${a}:${b}`, type, a, b })),
});
const labels = (s, viewer) =>
  Object.fromEntries(getUserRelationships(s, viewer).map((r) => [r.name, r]));

test("father's wife: exact name 'mother', but marked NOT confirmed", () => {
  const s = state([["Ravi", "M"], ["Meena", "F"], ["Kavin", "M"]],
    [["parent", "Ravi", "Kavin"], ["spouse", "Meena", "Ravi"]]);
  const r = labels(s, "Kavin");
  assert.strictEqual(r.Meena.chainLabel, "father's wife");
  assert.strictEqual(r.Meena.label, "mother");
  assert.strictEqual(r.Meena.confirmed, false);
  assert.strictEqual(r.Meena.basis, "inferred");
});

test("sibling chains: exact name 'sister', but marked NOT confirmed", () => {
  const s = state([["Arun", "M"], ["Bala", "M"], ["Chitra", "F"]],
    [["sibling", "Arun", "Bala"], ["sibling", "Bala", "Chitra"]]);
  assert.strictEqual(labels(s, "Arun").Chitra.label, "sister");
  assert.strictEqual(labels(s, "Arun").Chitra.confirmed, false);
  assert.strictEqual(labels(s, "Arun").Chitra.chainLabel, "brother's sister");
});

test("half-siblings: label and path agree", () => {
  const s = state([["Dad", "M"], ["X", "M"], ["Y", "M"], ["MomX", "F"], ["MomY", "F"]],
    [["parent", "Dad", "X"], ["parent", "Dad", "Y"], ["parent", "MomX", "X"], ["parent", "MomY", "Y"]]);
  const r = labels(s, "X");
  assert.strictEqual(r.Y.label, "half-brother");
  assert.deepStrictEqual(r.Y.path, ["brother"]);
});

test("extended family labels", () => {
  const s = state(
    [["GF", "M"], ["GM", "F"], ["Dad", "M"], ["Mom", "F"], ["Me", "M"], ["Uncle", "M"], ["UWife", "F"],
     ["Cousin", "F"], ["Wife", "F"], ["FIL", "M"], ["WSis", "F"], ["WSisH", "M"], ["Son", "M"], ["DIL", "F"],
     ["DILF", "M"], ["Sis", "F"], ["SisH", "M"], ["Neph", "M"]],
    [["parent", "GF", "Dad"], ["parent", "GM", "Dad"], ["parent", "GF", "Uncle"], ["parent", "GM", "Uncle"],
     ["parent", "Dad", "Me"], ["parent", "Mom", "Me"], ["spouse", "Uncle", "UWife"], ["parent", "Uncle", "Cousin"],
     ["spouse", "Me", "Wife"], ["parent", "FIL", "Wife"], ["parent", "FIL", "WSis"], ["spouse", "WSis", "WSisH"],
     ["parent", "Me", "Son"], ["spouse", "Son", "DIL"], ["parent", "DILF", "DIL"], ["parent", "Dad", "Sis"],
     ["parent", "Mom", "Sis"], ["spouse", "Sis", "SisH"], ["parent", "Sis", "Neph"]]);
  const r = labels(s, "Me");
  const expected = {
    GF: "grandfather", Uncle: "uncle", UWife: "aunt", Cousin: "first cousin", FIL: "father-in-law",
    WSis: "sister-in-law", WSisH: "co-brother", DIL: "daughter-in-law", DILF: "co-father-in-law",
    Sis: "sister", SisH: "brother-in-law", Neph: "nephew", Wife: "wife",
  };
  for (const [name, label] of Object.entries(expected)) {
    assert.strictEqual(r[name].label.replace(" (by marriage)", ""), label, name);
    assert.strictEqual(r[name].confirmed, true, name + " should be confirmed");
  }
  assert.strictEqual(r.Wife.basis, "confirmed");
  assert.strictEqual(r.GF.basis, "derived");
});

test("intent router handles spelling, plurals and Tanglish", () => {
  assert.strictEqual(detectIntent("who is my fathr").relation, "father");
  assert.strictEqual(detectIntent("who are my sons").relation, "son");
  assert.strictEqual(detectIntent("who is my grand father").relation, "grandfather");
  assert.deepStrictEqual(detectIntent("En amma oda appa yaaru?").path, ["mother", "father"]);
  assert.deepStrictEqual(detectIntent("father of my mother").path, ["mother", "father"]);
  assert.strictEqual(detectIntent("how is Ravi Kumar related to me").personName, "ravi kumar");
  assert.strictEqual(detectIntent("what is the weather today").intent, "LLM_REQUIRED");
});

test("sibling's parents are only 'likely' parents, never confirmed", () => {
  const { ConfirmedGraph } = require("../relationships/confirmedGraph");
  const s = state([["Balaji", "M"], ["lakshmi", "F"], ["guru", "M"], ["Praneshwar", "M"]],
    [["sibling", "Balaji", "lakshmi"], ["parent", "guru", "lakshmi"], ["parent", "Praneshwar", "guru"]]);
  const strict = new ConfirmedGraph(s.persons, s.relationships);
  const likely = new ConfirmedGraph(s.persons, s.relationships, { assumeSiblingParents: true });
  assert.strictEqual(strict.describe("Balaji", "guru").label, "sister's father");
  assert.strictEqual(likely.describe("Balaji", "Praneshwar").label, "grandfather");
  assert.strictEqual(likely.describe("Balaji", "Praneshwar").basis, "likely");
});

test("app help questions are routed to APP_HELP and answered by the local FAQ", () => {
  const { findHelpAnswer } = require("../ai/appHelp");
  assert.strictEqual(detectIntent("how to create family tree").intent, "APP_HELP");
  assert.strictEqual(detectIntent("how do i add a realtive").intent, "APP_HELP");
  assert.strictEqual(detectIntent("how is Ravi related to me").intent, "FIND_RELATIONSHIP");
  assert.strictEqual(detectIntent("how many family members do i have").intent, "FAMILY_COUNT");
  assert.strictEqual(findHelpAnswer("how to create family tree").id, "create-tree");
  assert.strictEqual(findHelpAnswer("help").id, "assistant");
  assert.strictEqual(findHelpAnswer("how do i change my password"), null);
});

test("request commands are parsed, but never sent without confirmation", () => {
  const { parseRequestCommand, parseDraftReply, extractEmail } = require("../ai/actionParser");
  const a = parseRequestCommand("make a request to brother relation with ravi@gmail.com");
  assert.strictEqual(a.relation, "Brother");
  assert.strictEqual(a.email, "ravi@gmail.com");
  const b = parseRequestCommand("add ravi kumar as my brother ravi at gmail dot com");
  assert.strictEqual(b.personName, "Ravi Kumar");
  assert.strictEqual(b.email, "ravi@gmail.com");
  const c = parseRequestCommand("add Murugan as guru's father");
  assert.strictEqual(c.subjectName, "Guru");
  assert.strictEqual(c.relation, "Father");
  assert.strictEqual(parseRequestCommand("how do i add my brother"), null);
  assert.strictEqual(parseRequestCommand("who is my brother"), null);
  assert.strictEqual(extractEmail("priya dot s at gmail dot com").email, "priya.s@gmail.com");
  assert.deepStrictEqual(parseDraftReply("his name is Ravi Kumar"), { personName: "Ravi Kumar" });
  assert.strictEqual(detectIntent("add Ravi as my brother ravi@gmail.com").intent, "RELATIONSHIP_REQUEST");
});