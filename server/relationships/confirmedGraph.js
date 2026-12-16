// server/relationships/confirmedGraph.js
// =====================================================================
// The ONE relationship engine used by the server, the AI assistant and
// the tree labels.
//
// It only uses rows from family_relationships (accepted relationships).
// It never assumes anything:
//   - a spouse is NOT assumed to be the other parent of your child
//   - "brother's brother" is NOT assumed to be your brother
//   - no placeholder people are created
//
// Every answer carries a basis:
//   confirmed : one stored relationship row (e.g. your father)
//   derived   : follows logically from stored rows only
//               (father's father = grandfather, people who share a
//                confirmed parent = siblings)
//   likely    : ONLY when the graph is built with { assumeSiblingParents: true }.
//               Your confirmed sibling's parent is probably your parent too,
//               but that link was never confirmed (you could be half-siblings).
//               Used as a clearly-labelled fallback, never as a fact.
//
// The label is always calculated FROM the path, so the label and the
// path can never disagree.
// =====================================================================

const WORDS = {
  parent: ["father", "mother", "parent"],
  child: ["son", "daughter", "child"],
  sibling: ["brother", "sister", "sibling"],
  spouse: ["husband", "wife", "spouse"],
};

// relation word -> [kind, required gender]
const STEP_KIND = {
  father: ["parent", "M"], mother: ["parent", "F"], parent: ["parent", null],
  son: ["child", "M"], daughter: ["child", "F"], child: ["child", null],
  brother: ["sibling", "M"], sister: ["sibling", "F"], sibling: ["sibling", null],
  husband: ["spouse", "M"], wife: ["spouse", "F"], spouse: ["spouse", null],
};

const pick = (g, m, f, n) => (g === "M" ? m : g === "F" ? f : n);
const word = (kind, g) => pick(g, ...WORDS[kind]);
const greats = (k) => "great-".repeat(Math.max(0, k));
const ordinal = (n) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  const words = { 1: "first", 2: "second", 3: "third", 4: "fourth" };
  return words[n] || n + (s[(v - 20) % 10] || s[v] || s[0]);
};
const times = (n) => ({ 1: "once", 2: "twice", 3: "thrice" }[n] || `${n} times`);

// Name for a straight blood line: "up" generations up, then "down" generations down.
function bloodTerm(up, down, g, half = false) {
  if (up === 0 && down === 0) return "self";
  if (down === 0) {
    const b = pick(g, "father", "mother", "parent");
    return up === 1 ? b : `${greats(up - 2)}grand${b}`;
  }
  if (up === 0) {
    const b = pick(g, "son", "daughter", "child");
    return down === 1 ? b : `${greats(down - 2)}grand${b}`;
  }
  if (up === 1 && down === 1) return (half ? "half-" : "") + pick(g, "brother", "sister", "sibling");
  if (up === 1) {
    const b = pick(g, "nephew", "niece", "nephew/niece");
    return down === 2 ? b : `${greats(down - 3)}grand${b}`;
  }
  if (down === 1) {
    const b = pick(g, "uncle", "aunt", "uncle/aunt");
    return up === 2 ? b : `${greats(up - 3)}grand${b}`;
  }
  const degree = Math.min(up, down) - 1;
  const removed = Math.abs(up - down);
  return `${ordinal(degree)} cousin${removed ? ` ${times(removed)} removed` : ""}`;
}

class ConfirmedGraph {
  /**
   * @param persons       { [id]: { id, name, gender } }
   * @param relationships [{ id, type: 'parent'|'spouse'|'sibling', a, b }]
   *                      parent: a is the parent of b
   */
  constructor(persons, relationships, { assumeSiblingParents = false } = {}) {
    this.persons = persons || {};
    this.assumeSiblingParents = assumeSiblingParents;
    this.parents = new Map();   // child  -> Map(parent -> relId)
    this.children = new Map();  // parent -> Map(child  -> relId)
    this.spouses = new Map();   // a      -> Map(b      -> relId)
    this.siblings = new Map();  // a      -> Map(b      -> relId)  (explicit only)
    this._siblingCache = new Map();

    for (const r of relationships || []) {
      if (!r || r.a === r.b || !this.persons[r.a] || !this.persons[r.b]) continue;
      if (r.type === "parent") {
        this.#set(this.parents, r.b, r.a, r.id);
        this.#set(this.children, r.a, r.b, r.id);
      } else if (r.type === "spouse") {
        this.#set(this.spouses, r.a, r.b, r.id);
        this.#set(this.spouses, r.b, r.a, r.id);
      } else if (r.type === "sibling") {
        this.#set(this.siblings, r.a, r.b, r.id);
        this.#set(this.siblings, r.b, r.a, r.id);
      }
    }
  }

  #set(map, a, b, relId) {
    if (!map.has(a)) map.set(a, new Map());
    map.get(a).set(b, relId);
  }

  has(id) { return Boolean(this.persons[id]); }
  gender(id) { return this.persons[id]?.gender || null; }
  name(id) { return this.persons[id]?.name || "Unknown"; }
  parentsOf(id) { return [...(this.parents.get(id)?.keys() || [])]; }
  childrenOf(id) { return [...(this.children.get(id)?.keys() || [])]; }
  spousesOf(id) { return [...(this.spouses.get(id)?.keys() || [])]; }

  /**
   * Siblings of a person.
   *  - explicit sibling rows  -> basis "confirmed"
   *  - shares a confirmed parent -> basis "derived"
   *    (marked half only when BOTH have two confirmed parents and share exactly one)
   * Returns Map(otherId -> { basis, relIds, half })
   */
  siblingsOf(id) {
    if (this._siblingCache.has(id)) return this._siblingCache.get(id);
    const out = new Map();

    for (const [other, relId] of this.siblings.get(id) || []) {
      out.set(other, { basis: "confirmed", relIds: [relId], half: false });
    }

    const myParents = this.parents.get(id) || new Map();
    for (const [parent, myRel] of myParents) {
      for (const [other, otherRel] of this.children.get(parent) || []) {
        if (other === id || out.has(other)) continue;
        const theirParents = this.parents.get(other) || new Map();
        const shared = [...myParents.keys()].filter((p) => theirParents.has(p)).length;
        const half = shared === 1 && myParents.size === 2 && theirParents.size === 2;
        out.set(other, { basis: "derived", relIds: [myRel, otherRel], via: parent, half });
      }
    }

    this._siblingCache.set(id, out);
    return out;
  }

  /** All one-step neighbours with their kind and basis. */
  neighbours(id) {
    const list = [];
    for (const [to, relId] of this.parents.get(id) || []) list.push({ to, kind: "parent", basis: "confirmed", relIds: [relId] });
    for (const [to, relId] of this.children.get(id) || []) list.push({ to, kind: "child", basis: "confirmed", relIds: [relId] });
    for (const [to, info] of this.siblingsOf(id)) list.push({ to, kind: "sibling", ...info });
    for (const [to, relId] of this.spouses.get(id) || []) list.push({ to, kind: "spouse", basis: "confirmed", relIds: [relId] });
    if (this.assumeSiblingParents) list.push(...this.likelyParents(id));
    return list;
  }

  /**
   * Parents of a confirmed (explicit) sibling that are not confirmed as this
   * person's parents. Skipped when it would clash with a confirmed parent
   * (same gender slot already filled, or two parents already confirmed).
   */
  likelyParents(id) {
    const mine = this.parents.get(id) || new Map();
    if (mine.size >= 2) return [];
    const out = new Map();
    const slotFree = (parent) => {
      const g = this.gender(parent);
      return !(g && [...mine.keys()].some((p) => this.gender(p) === g));
    };

    // 1. Your confirmed sibling's parent
    for (const [sibling, siblingRel] of this.siblings.get(id) || []) {
      for (const [parent, parentRel] of this.parents.get(sibling) || []) {
        if (mine.has(parent) || out.has(parent) || parent === id || !slotFree(parent)) continue;
        out.set(parent, { to: parent, kind: "parent", basis: "likely", via: sibling, viaType: "sibling", relIds: [siblingRel, parentRel] });
      }
    }

    // 2. The only spouse of your confirmed parent ("father's wife" -> likely mother)
    for (const [parent, parentRel] of mine) {
      const spouses = this.spouses.get(parent) || new Map();
      if (spouses.size !== 1) continue; // more than one spouse: don't guess
      for (const [spouse, spouseRel] of spouses) {
        if (mine.has(spouse) || out.has(spouse) || spouse === id || !slotFree(spouse)) continue;
        out.set(spouse, { to: spouse, kind: "parent", basis: "likely", via: parent, viaType: "spouse", relIds: [parentRel, spouseRel] });
      }
    }

    return [...out.values()].slice(0, 2 - mine.size);
  }

  /** People related to `id` by one relation word (father, sister, spouse...). */
  related(id, relationWord) {
    const spec = STEP_KIND[relationWord];
    if (!spec) throw new Error(`Unsupported relation: ${relationWord}`);
    const [kind, gender] = spec;
    return this.neighbours(id).filter(
      (n) => n.kind === kind && (!gender || this.gender(n.to) === gender)
    );
  }

  ancestorsOf(id) {
    const seen = new Set();
    const queue = [id];
    for (let i = 0; i < queue.length; i++) {
      for (const p of this.parentsOf(queue[i])) {
        if (!seen.has(p)) { seen.add(p); queue.push(p); }
      }
    }
    return seen;
  }

  descendantsOf(id) {
    const seen = new Set();
    const queue = [id];
    for (let i = 0; i < queue.length; i++) {
      for (const c of this.childrenOf(queue[i])) {
        if (!seen.has(c)) { seen.add(c); queue.push(c); }
      }
    }
    return seen;
  }

  /**
   * One breadth-first search from the viewer. Returns Map(id -> previous edge)
   * so the shortest path to EVERY reachable person costs one search,
   * instead of one search per person.
   */
  searchFrom(fromId, maxDepth = 15) {
    const prev = new Map([[fromId, null]]);
    const depth = new Map([[fromId, 0]]);
    const queue = [fromId];
    for (let i = 0; i < queue.length; i++) {
      const cur = queue[i];
      if (depth.get(cur) >= maxDepth) continue;
      for (const edge of this.neighbours(cur)) {
        if (prev.has(edge.to)) continue;
        prev.set(edge.to, { from: cur, ...edge });
        depth.set(edge.to, depth.get(cur) + 1);
        queue.push(edge.to);
      }
    }
    return prev;
  }

  /** Build the full description (path, label, basis) from a search result. */
  describeFrom(search, fromId, toId) {
    if (!search.has(toId) || fromId === toId) return null;
    const edges = [];
    for (let cur = toId; search.get(cur); cur = search.get(cur).from) edges.unshift(search.get(cur));

    const steps = edges.map((e) => ({
      from: e.from,
      to: e.to,
      kind: e.kind,
      word: (e.half ? "half-" : "") + word(e.kind, this.gender(e.to)),
      basis: e.basis,
      via: e.via || null,
      viaType: e.viaType || null,
      half: Boolean(e.half),
      relIds: e.relIds,
    }));

    const basis = steps.some((s) => s.basis === "likely")
      ? "likely"
      : steps.length === 1 && steps[0].basis === "confirmed" ? "confirmed" : "derived";

    return {
      id: toId,
      name: this.name(toId),
      label: labelFromSteps(steps, this),
      basis,
      path: steps.map((s) => s.word.replace(/^half-/, "")),
      personPath: [fromId, ...steps.map((s) => s.to)],
      steps,
      depth: steps.length,
    };
  }

  describe(fromId, toId) {
    return this.describeFrom(this.searchFrom(fromId), fromId, toId);
  }

  /** Every reachable person, described relative to the viewer. */
  describeAll(fromId) {
    const search = this.searchFrom(fromId);
    const out = [];
    for (const id of search.keys()) {
      if (id === fromId) continue;
      const d = this.describeFrom(search, fromId, id);
      if (d) out.push(d);
    }
    return out;
  }
}

// ---------------------------------------------------------------------
// Label from path
// ---------------------------------------------------------------------

// Turn a run of blood steps (no spouse steps) into up/down counts.
// Returns null when the run is not a straight "up, then down" line.
function bloodShape(run) {
  const moves = [];
  for (const s of run) {
    if (s.kind === "parent") moves.push("U");
    else if (s.kind === "child") moves.push("D");
    else if (s.kind === "sibling") moves.push("U", "D");
  }
  const seq = moves.join("");
  if (!/^U*D*$/.test(seq)) return null;
  const up = (seq.match(/U/g) || []).length;
  const down = seq.length - up;
  const half = run.length === 1 && run[0].kind === "sibling" && run[0].half;
  return { up, down, half };
}

function labelFromSteps(steps, graph) {
  // Split into spouse items and blood runs
  const items = [];
  let run = [];
  const flush = () => {
    if (!run.length) return;
    const last = run[run.length - 1];
    items.push({ type: "B", run, shape: bloodShape(run), g: graph.gender(last.to) });
    run = [];
  };
  for (const s of steps) {
    if (s.kind === "spouse") { flush(); items.push({ type: "S", g: graph.gender(s.to) }); }
    else run.push(s);
  }
  flush();

  const tg = graph.gender(steps[steps.length - 1].to);
  const isSib = (it) => it?.type === "B" && it.shape && it.shape.up === 1 && it.shape.down === 1;
  const sig = items.map((i) => i.type).join("");

  // Plain blood
  if (sig === "B" && items[0].shape) {
    const { up, down, half } = items[0].shape;
    return bloodTerm(up, down, tg, half);
  }
  // Spouse
  if (sig === "S") return word("spouse", tg);

  // Spouse's blood relative
  if (sig === "SB" && items[1].shape) {
    const { up, down } = items[1].shape;
    if (down === 0) return `${bloodTerm(up, 0, tg)}-in-law`;          // father-in-law, grandfather-in-law
    if (up === 1 && down === 1) return pick(tg, "brother-in-law", "sister-in-law", "sibling-in-law");
  }

  // Blood relative's spouse
  if (sig === "BS" && items[0].shape) {
    const { up, down } = items[0].shape;
    if (up === 0) return `${bloodTerm(0, down, tg)}-in-law`;           // son-in-law, granddaughter-in-law
    if (up === 1 && down === 1) return pick(tg, "brother-in-law", "sister-in-law", "sibling-in-law");
    if (down === 1 && up >= 2) return bloodTerm(up, 1, tg);           // parent's brother's wife = aunt
  }

  // Spouse's sibling's spouse
  if (sig === "SBS" && isSib(items[1])) {
    const sameSide = items[1].g && items[0].g && items[1].g === items[0].g;
    return sameSide
      ? pick(tg, "co-brother", "co-sister", "co-sibling-in-law")
      : pick(tg, "brother-in-law", "sister-in-law", "sibling-in-law");
  }

  // Child's spouse's parent
  if (sig === "BSB" && items[0].shape?.up === 0 && items[0].shape?.down === 1
      && items[2].shape?.up === 1 && items[2].shape?.down === 0) {
    return pick(tg, "co-father-in-law", "co-mother-in-law", "co-parent-in-law");
  }

  // Anything else: an honest chain, e.g. "wife's son" or "brother's brother"
  const parts = items.map((it) => {
    if (it.type === "S") return word("spouse", it.g);
    if (it.shape) return bloodTerm(it.shape.up, it.shape.down, it.g, it.shape.half);
    return it.run.map((s) => s.word).join("'s ");
  });
  return parts.join("'s ");
}

module.exports = { ConfirmedGraph, STEP_KIND, bloodTerm, labelFromSteps, word };