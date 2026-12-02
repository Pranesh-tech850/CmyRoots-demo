/* =========================================================
   familyLogic.js  (pure functions, no React)

   Takes the server snapshot { persons, relationships } and
   derives everything the UI needs:
     - buildGraph          : fast lookups (parents / children / spouses / siblings)
     - getLabel            : "Father", "Son", "Wife"... relative to the viewer
     - layoutTree          : generation rows -> x/y positions
                             + empty "Add person" cards (slots)
     - findConnectionPath  : chain of people linking the viewer to someone
========================================================= */

export const relationshipTemplates = [
  { value: "Father", label: "Father", hint: "Parent" },
  { value: "Mother", label: "Mother", hint: "Parent" },
  { value: "Brother", label: "Brother", hint: "Sibling" },
  { value: "Sister", label: "Sister", hint: "Sibling" },
  { value: "Husband", label: "Husband", hint: "Partner" },
  { value: "Wife", label: "Wife", hint: "Partner" },
  { value: "Spouse", label: "Spouse", hint: "Partner" },
  { value: "Son", label: "Son", hint: "Child" },
  { value: "Daughter", label: "Daughter", hint: "Child" },
  { value: "Grandfather", label: "Grandfather", hint: "Grandparent" },
  { value: "Grandmother", label: "Grandmother", hint: "Grandparent" },
];

/* The server only knows direct relations. A grandparent is added as the
   Father / Mother of one of the person's PARENTS, so the UI converts:
     Grandfather of X  ->  Father of (a parent of X)
     Grandmother of X  ->  Mother of (a parent of X)                    */
export const GRAND = { Grandfather: "Father", Grandmother: "Mother" };

export const normName = (n) => String(n || "").replace(/\s+/g, " ").trim().toLowerCase();

const EMPTY = new Set();

export function buildGraph({ persons = [], relationships = [] } = {}) {
  const byId = {};
  persons.forEach((p) => (byId[p.id] = p));

  const parents = {};
  const children = {};
  const spouses = {};
  const explicitSiblings = {};
  const add = (map, k, v) => {
    (map[k] = map[k] || new Set()).add(v);
  };

  relationships.forEach((r) => {
    if (r.type === "parent") {
      add(parents, r.b, r.a);
      add(children, r.a, r.b);
    } else if (r.type === "spouse") {
      add(spouses, r.a, r.b);
      add(spouses, r.b, r.a);
    } else if (r.type === "sibling") {
      add(explicitSiblings, r.a, r.b);
      add(explicitSiblings, r.b, r.a);
    }
  });

  const get = (map, id) => map[id] || EMPTY;

  /* one step: explicit sibling edges + anyone who shares a parent */
  const directSiblings = (id) => {
    const out = new Set(get(explicitSiblings, id));
    get(parents, id).forEach((p) =>
      get(children, p).forEach((c) => c !== id && out.add(c))
    );
    return out;
  };

  /* the whole sibling group: my brother's brother is also my brother */
  const siblingCache = {};
  const siblings = (id) => {
    if (siblingCache[id]) return siblingCache[id];
    const seen = new Set([id]);
    const queue = [id];
    while (queue.length) {
      directSiblings(queue.shift()).forEach((s) => {
        if (!seen.has(s)) {
          seen.add(s);
          queue.push(s);
        }
      });
    }
    seen.delete(id);
    return (siblingCache[id] = seen);
  };

  return {
    byId,
    parents: (id) => get(parents, id),
    children: (id) => get(children, id),
    spouses: (id) => get(spouses, id),
    siblings,
  };
}

/* everyone linked to `startId` through ANY chain of relatives
   (used to tell "in my family tree" apart from "just a member of the app") */
export function connectedIds(g, startId) {
  const seen = new Set([startId]);
  const queue = [startId];
  while (queue.length) {
    const id = queue.shift();
    [...g.parents(id), ...g.children(id), ...g.spouses(id), ...g.siblings(id)].forEach(
      (n) => {
        if (!seen.has(n)) {
          seen.add(n);
          queue.push(n);
        }
      }
    );
  }
  return seen;
}

/* =========================================================
   LABELS (derived, never stored)

   getLabel(g, viewerId, id) answers "who is <id> to <viewerId>?" for ANY
   relation, in three layers:

   1. BLOOD      - walk up to a common ancestor, then down:
                   (up 1, down 0) Father      (up 2, down 1) Uncle
                   (up 1, down 2) Nephew      (up 2, down 2) Cousin ...
                   Brothers/sisters are treated as a family unit: they share
                   parents even when the parents are not on the tree yet.
   2. MARRIAGE   - "blood relative of my spouse"  (Father-in-law, Brother-in-law...)
                   "spouse of my blood relative"  (Sister-in-law, Aunt, Niece-in-law...)
   3. ANYTHING ELSE - spelled out step by step: "Brother's Wife's Father".
========================================================= */

const byGender = (gender, m, f, neutral) =>
  gender === "M" ? m : gender === "F" ? f : neutral;

const greats = (n) => (n > 0 ? "Great-".repeat(n) : "");
const ordinal = (n) => (n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`);
const MAX_DEPTH = 8;

/* parents, plus the parents of every brother/sister (siblings share parents) */
function upOf(g, id) {
  const out = new Set(g.parents(id));
  g.siblings(id).forEach((s) => g.parents(s).forEach((p) => out.add(p)));
  return out;
}

/* id -> shortest number of steps from `start` using `next(id)` */
function depthMap(start, next) {
  const depth = new Map([[start, 0]]);
  let level = [start];
  for (let d = 1; d <= MAX_DEPTH && level.length; d++) {
    const nextLevel = [];
    level.forEach((id) =>
      next(id).forEach((n) => {
        if (!depth.has(n)) {
          depth.set(n, d);
          nextLevel.push(n);
        }
      })
    );
    level = nextLevel;
  }
  return depth;
}

/* Blood relation of `to` as seen from `from`: { up, down } or null.
   `up` generations to the closest common ancestor (or sibling group), `down` from there. */
function bloodRelation(g, from, to) {
  if (from === to) return { up: 0, down: 0 };
  const ups = depthMap(from, (id) => upOf(g, id));
  const downCache = new Map();
  const downFrom = (a) => {
    if (!downCache.has(a)) downCache.set(a, depthMap(a, (id) => g.children(id)));
    return downCache.get(a);
  };

  let best = null;
  const consider = (up, down) => {
    if (!best || up + down < best.up + best.down) best = { up, down };
  };
  ups.forEach((u, a) => {
    const d = downFrom(a).get(to);
    if (d !== undefined && u + d > 0) consider(u, d); // common ancestor `a`
    g.siblings(a).forEach((s) => {
      const ds = downFrom(s).get(to); // brothers/sisters with no parents on the tree
      if (ds !== undefined) consider(u + 1, ds + 1);
    });
  });
  return best;
}

function bloodName(gender, { up, down }) {
  if (up === 0 && down === 0) return "Me";
  if (down === 0) {
    if (up === 1) return byGender(gender, "Father", "Mother", "Parent");
    return greats(up - 2) + byGender(gender, "Grandfather", "Grandmother", "Grandparent");
  }
  if (up === 0) {
    if (down === 1) return byGender(gender, "Son", "Daughter", "Child");
    return greats(down - 2) + byGender(gender, "Grandson", "Granddaughter", "Grandchild");
  }
  if (up === 1 && down === 1) return byGender(gender, "Brother", "Sister", "Sibling");
  if (down === 1) {
    /* parent's brother/sister, grandparent's brother/sister ... */
    if (up === 2) return byGender(gender, "Uncle", "Aunt", "Parent's sibling");
    return greats(up - 2) + byGender(gender, "Uncle", "Aunt", "Uncle/Aunt");
  }
  if (up === 1) {
    /* brother/sister's children, grandchildren ... */
    if (down === 2) return byGender(gender, "Nephew", "Niece", "Sibling's child");
    return greats(down - 3) + byGender(gender, "Grandnephew", "Grandniece", "Grandnephew/niece");
  }
  /* both >= 2 : cousins */
  const degree = Math.min(up, down) - 1;
  const removed = Math.abs(up - down);
  const base = degree === 1 ? "Cousin" : `${ordinal(degree)} Cousin`;
  if (!removed) return base;
  return `${base} ${removed === 1 ? "once" : removed === 2 ? "twice" : `${removed} times`} removed`;
}

/* target is a BLOOD relative (b) of MY SPOUSE */
function inLawName(gender, b) {
  if (b.up === 1 && b.down === 0) return byGender(gender, "Father-in-law", "Mother-in-law", "Parent-in-law");
  if (b.up === 0 && b.down === 1) return byGender(gender, "Son", "Daughter", "Child"); // step-child
  if (b.up === 1 && b.down === 1) return byGender(gender, "Brother-in-law", "Sister-in-law", "Sibling-in-law");
  return `Spouse's ${bloodName(gender, b)}`;
}

/* target is the SPOUSE of my blood relative (b = how that relative is related to me) */
function spouseOfName(gender, relativeGender, b) {
  if (b.down === 0 && b.up === 1) return byGender(gender, "Father", "Mother", "Parent's spouse");
  if (b.down === 0) return bloodName(gender, b); // grandparent's spouse
  if (b.up === 0 && b.down === 1) return byGender(gender, "Son-in-law", "Daughter-in-law", "Child-in-law");
  if (b.up === 0) return greats(b.down - 2) + byGender(gender, "Grandson-in-law", "Granddaughter-in-law", "Grandchild-in-law");
  if (b.up === 1 && b.down === 1) return byGender(gender, "Brother-in-law", "Sister-in-law", "Sibling-in-law");
  if (b.down === 1) return bloodName(gender, { up: b.up, down: 1 }); // uncle's wife -> Aunt
  if (b.up === 1 && b.down === 2) return byGender(gender, "Nephew-in-law", "Niece-in-law", "Nephew/Niece-in-law");
  return `${bloodName(relativeGender, b)}'s ${byGender(gender, "Husband", "Wife", "Spouse")}`;
}

export function getLabel(g, viewerId, id) {
  if (id === viewerId) return "Me";
  if (!g.byId[viewerId] || !g.byId[id]) return "Relative";
  const gender = g.byId[id].gender;

  if (g.spouses(viewerId).has(id)) return byGender(gender, "Husband", "Wife", "Spouse");

  /* collect every way the two people could be related; the closest one wins */
  const options = [];
  const blood = bloodRelation(g, viewerId, id);
  if (blood) options.push({ cost: blood.up + blood.down, label: bloodName(gender, blood) });

  g.spouses(id).forEach((sp) => {
    const b = bloodRelation(g, viewerId, sp);
    if (b) options.push({ cost: b.up + b.down + 1, label: spouseOfName(gender, g.byId[sp]?.gender, b) });
  });
  g.spouses(viewerId).forEach((sp) => {
    const b = bloodRelation(g, sp, id);
    if (b) options.push({ cost: b.up + b.down + 1, label: inLawName(gender, b) });
  });

  if (options.length) return options.sort((a, b) => a.cost - b.cost)[0].label;

  /* anything more distant: spell the chain out, e.g. "Brother's Wife's Father" */
  const steps = findConnectionPath(g, viewerId, id);
  if (steps.length > 1 && steps.length <= 6) return steps.slice(1).map((s) => s.label).join("'s ");
  return "Relative";
}

/* =========================================================
   GRANDPARENT SLOTS

   For every parent of the focus person that is missing a father
   and/or a mother, we add an invisible "virtual person" to a
   COPY of the graph. The layout then treats it like any other
   person (so spacing and centring are handled for us), and at
   the end it is turned into an empty "Add person" card.

   Clicking such a card means:
     "add a <Father|Mother> to <that parent>"
========================================================= */

const unionSet = (a, b) => {
  if (!b || !b.size) return a;
  const out = new Set(a);
  b.forEach((v) => out.add(v));
  return out;
};

function withGrandparentSlots(g, focusId) {
  const byId = { ...g.byId };
  const extraParents = {};
  const extraChildren = {};
  const extraSpouses = {};
  const put = (map, k, v) => (map[k] = map[k] || new Set()).add(v);

  [...g.parents(focusId)]
    .filter((p) => g.byId[p])
    .forEach((p) => {
      const grandparents = [...g.parents(p)].filter((id) => g.byId[id]);
      /* a grandfather's wife (or a grandmother's husband) also fills the slot */
      const grandSide = new Set(grandparents);
      grandparents.forEach((gp) => g.spouses(gp).forEach((sp) => g.byId[sp] && grandSide.add(sp)));
      const hasFather = [...grandSide].some((id) => g.byId[id].gender === "M");
      const hasMother = [...grandSide].some((id) => g.byId[id].gender === "F");

      const make = (relation, gender, label) => {
        const vid = `__slot:${p}:${relation}`;
        byId[vid] = { id: vid, name: "", gender, __slot: { slotOf: p, relation, label } };
        put(extraParents, p, vid);
        put(extraChildren, vid, p);
        return vid;
      };

      const virtuals = [];
      if (!hasFather) virtuals.push(make("Father", "M", "Grandfather"));
      if (!hasMother) virtuals.push(make("Mother", "F", "Grandmother"));

      /* keep the two grandparents side by side as a couple */
      if (virtuals.length === 2) {
        put(extraSpouses, virtuals[0], virtuals[1]);
        put(extraSpouses, virtuals[1], virtuals[0]);
      } else if (virtuals.length === 1 && grandparents.length) {
        put(extraSpouses, virtuals[0], grandparents[0]);
        put(extraSpouses, grandparents[0], virtuals[0]);
      }
    });

  return {
    byId,
    parents: (id) => unionSet(g.parents(id), extraParents[id]),
    children: (id) => unionSet(g.children(id), extraChildren[id]),
    spouses: (id) => unionSet(g.spouses(id), extraSpouses[id]),
    siblings: (id) => g.siblings(id),
  };
}

/* =========================================================
   LAYOUT

   1. Generation of everyone connected to the viewer
      (parent = -1, child = +1, spouse/sibling = same row).
   2. Top-down: each row is split into "units" (a person plus
      their spouse(s), kept side by side). Units that share the
      same parents form a cluster centred under those parents.
   3. Overlaps are resolved left to right.

   Returns:
     positions     { personId: {x, y} }
     placeholders  [ { relation,      <- label shown on the card
                       slotRelation,  <- relation sent to the server
                       slotOf,        <- person the new relative is added to
                       position } ]
========================================================= */

export const GAP_X = 220;
export const GAP_Y = 190;

export function layoutTree(realGraph, focusId) {
  const g = withGrandparentSlots(realGraph, focusId);

  /* ---- 1. generations ---- */
  const gen = { [focusId]: 0 };
  const queue = [focusId];
  while (queue.length) {
    const id = queue.shift();
    const visit = (n, l) => {
      if (!(n in gen)) {
        gen[n] = l;
        queue.push(n);
      }
    };
    g.parents(id).forEach((n) => visit(n, gen[id] - 1));
    g.children(id).forEach((n) => visit(n, gen[id] + 1));
    g.spouses(id).forEach((n) => visit(n, gen[id]));
    g.siblings(id).forEach((n) => visit(n, gen[id]));
  }

  const rows = {};
  Object.keys(gen).forEach((id) => {
    (rows[gen[id]] = rows[gen[id]] || []).push(id);
  });

  /* ---- 2. x positions ---- */
  const x = {};
  const genderRank = (id) => ({ M: 0, F: 1 }[g.byId[id]?.gender] ?? 2);
  const order = (a, b) =>
    (a === focusId ? -1 : b === focusId ? 1 : 0) ||
    genderRank(a) - genderRank(b) ||
    (g.byId[a]?.name || "").localeCompare(g.byId[b]?.name || "");

  Object.keys(rows)
    .map(Number)
    .sort((a, b) => a - b)
    .forEach((L) => {
      const ids = rows[L].sort(order);
      const seen = new Set();
      const clusters = [];
      const byKey = {};

      ids.forEach((id) => {
        if (seen.has(id)) return;
        const unit = [
          id,
          ...[...g.spouses(id)]
            .filter((s) => s !== id && gen[s] === L && !seen.has(s))
            .sort(order),
        ];
        if (id === focusId && L === 0 && !g.spouses(focusId).size) {
          unit.push("__spouse_slot__");
        }
        unit.forEach((m) => seen.add(m));

        const ps = unit
          .filter((m) => m !== "__spouse_slot__")
          .flatMap((m) => [...g.parents(m)])
          .filter((p) => p in x);
        const desired = ps.length ? ps.reduce((sum, p) => sum + x[p], 0) / ps.length : null;
        const key = desired === null ? `n${clusters.length}` : String(Math.round(desired));

        if (!byKey[key]) {
          byKey[key] = { desired, members: [] };
          clusters.push(byKey[key]);
        }
        byKey[key].members.push(...unit);
      });

      clusters.sort(
        (a, b) =>
          (a.desired === null) - (b.desired === null) || (a.desired ?? 0) - (b.desired ?? 0)
      );

      let cursor = null;
      clusters.forEach((c) => {
        const width = (c.members.length - 1) * GAP_X;
        let left = c.desired === null ? (cursor === null ? 0 : cursor + GAP_X) : c.desired - width / 2;
        if (cursor !== null) left = Math.max(left, cursor + GAP_X);
        c.members.forEach((m, i) => {
          x[m] = left + i * GAP_X;
        });
        cursor = left + width;
      });
    });

  /* ---- 3. empty "add person" cards around the viewer ---- */
  const realRows = (L) => (rows[L] || []).filter((id) => id !== "__spouse_slot__");
  const rowStats = (L) => {
    const xs = realRows(L).map((id) => x[id]);
    return xs.length ? { min: Math.min(...xs), max: Math.max(...xs) } : null;
  };
  const hasGender = (set, gender) => [...set].some((id) => g.byId[id]?.gender === gender);
  const fx = x[focusId];
  const placeholders = [];
  const slot = (relation, px, L) =>
    placeholders.push({
      relation,
      slotRelation: relation,
      slotOf: focusId,
      position: { x: px, y: L * GAP_Y },
    });

  const up = rowStats(-1);
  if (!hasGender(g.parents(focusId), "M")) slot("Father", up ? up.min - GAP_X : fx - GAP_X / 2, -1);
  if (!hasGender(g.parents(focusId), "F")) slot("Mother", up ? up.max + GAP_X : fx + GAP_X / 2, -1);

  const mid = rowStats(0);
  let left = mid ? mid.min : fx;
  if (!hasGender(g.siblings(focusId), "M")) slot("Brother", (left -= GAP_X), 0);
  if (!hasGender(g.siblings(focusId), "F")) slot("Sister", (left -= GAP_X), 0);

  if (x["__spouse_slot__"] !== undefined) {
    slot("Spouse", x["__spouse_slot__"], 0);
    delete x["__spouse_slot__"];
  } else if (!g.spouses(focusId).size) {
    let right = mid ? mid.max : fx;
    slot("Spouse", (right += GAP_X), 0);
  }

  const spouses = [...g.spouses(focusId)].filter((s) => s in x);
  const coupleMid = spouses.length ? (fx + x[spouses[0]]) / 2 : fx;
  const down = rowStats(1);
  if (!hasGender(g.children(focusId), "M")) slot("Son", down ? down.min - GAP_X : coupleMid - GAP_X / 2, 1);
  if (!hasGender(g.children(focusId), "F")) slot("Daughter", down ? down.max + GAP_X : coupleMid + GAP_X / 2, 1);

  /* ---- 4. real people -> positions, virtual people -> grandparent cards ---- */
  const positions = {};
  Object.keys(gen).forEach((id) => {
    const pos = { x: x[id], y: gen[id] * GAP_Y };
    const v = g.byId[id]?.__slot;
    if (v) {
      placeholders.push({
        relation: v.label, // shown on the card: "Grandfather"
        slotRelation: v.relation, // sent to the server: "Father" (of slotOf)
        slotOf: v.slotOf,
        position: pos,
      });
    } else {
      positions[id] = pos;
    }
  });

  return { positions, placeholders };
}

/* =========================================================
   CONNECTION PATH

   Shortest chain of people linking fromId (viewer) to toId.
   Each step's label is how THAT person relates to the step before.
========================================================= */

const STEP_LABELS = {
  parent: ["Father", "Mother", "Parent"],
  child: ["Son", "Daughter", "Child"],
  spouse: ["Husband", "Wife", "Spouse"],
  sibling: ["Brother", "Sister", "Sibling"],
};

export function findConnectionPath(g, fromId, toId) {
  if (!g.byId[fromId] || !g.byId[toId]) return [];

  const prev = { [fromId]: null };
  const queue = [fromId];
  let found = fromId === toId;

  while (queue.length && !found) {
    const id = queue.shift();
    const neighbours = [
      ["spouse", g.spouses(id)],
      ["sibling", g.siblings(id)],
      ["parent", g.parents(id)],
      ["child", g.children(id)],
    ];
    for (const [kind, set] of neighbours) {
      for (const n of set) {
        if (n in prev || !g.byId[n]) continue;
        prev[n] = { from: id, kind };
        if (n === toId) {
          found = true;
          break;
        }
        queue.push(n);
      }
      if (found) break;
    }
  }

  if (!found) return [];

  const chain = [];
  for (let cur = toId; cur; cur = prev[cur]?.from) {
    chain.unshift(cur);
    if (cur === fromId) break;
  }

  return chain.map((id, i) => {
    if (i === 0) return { id, name: g.byId[id].name, kind: null, label: "Me" };
    const { kind } = prev[id];
    return {
      id,
      name: g.byId[id].name,
      kind,
      label: byGender(g.byId[id].gender, ...STEP_LABELS[kind]),
    };
  });
}