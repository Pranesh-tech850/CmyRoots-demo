const RELATIONSHIP_MAP = {

    // Direct relationships
    father: [["father"]],
    mother: [["mother"]],
    parent: [["parent"]],
    brother: [["brother"]],
    sister: [["sister"]],
    sibling: [["sibling"]],
    husband: [["husband"]],
    wife: [["wife"]],
    spouse: [["spouse"]],
    son: [["son"]],
    daughter: [["daughter"]],
    child: [["child"]],

    // Grandparents
    grandfather: [["parent", "father"]],
    grandmother: [["parent", "mother"]],
    grandparent: [["parent", "parent"]],

    // Grandchildren
    grandson: [["child", "son"]],
    granddaughter: [["child", "daughter"]],
    grandchild: [["child", "child"]],
    "great-grandson": [["child", "child", "son"]],
    "great-granddaughter": [["child", "child", "daughter"]],

    // Great-grandparents
    "great-grandfather": [["parent", "parent", "father"]],
    "great-grandmother": [["parent", "parent", "mother"]],

    // In-law relationships
    "father-in-law": [["spouse", "father"]],
    "mother-in-law": [["spouse", "mother"]],
    "son-in-law": [["daughter", "husband"]],
    "daughter-in-law": [["son", "wife"]],

    "brother-in-law": [
        ["spouse", "brother"],
        ["sister", "husband"],
        ["spouse", "sister", "husband"]
    ],

    "sister-in-law": [
        ["spouse", "sister"],
        ["brother", "wife"],
        ["spouse", "brother", "wife"]
    ],

    // Extended relationships
    uncle: [
        ["parent", "brother"],
        ["parent", "sister", "husband"]
    ],

    aunt: [
        ["parent", "sister"],
        ["parent", "brother", "wife"]
    ],

    nephew: [["sibling", "son"]],
    niece: [["sibling", "daughter"]],

    cousin: [["parent", "sibling", "child"]],

    "co-brother": [["wife", "sister", "husband"]],
    "co-sister": [["husband", "brother", "wife"]],

    grandnephew: [["sibling", "child", "son"]],
    grandniece: [["sibling", "child", "daughter"]],

    "great-grandnephew": [
        ["sibling", "child", "child", "son"]
    ],

    "great-grandniece": [
        ["sibling", "child", "child", "daughter"]
    ]
};

// "great-" versions, any number up to 5:
// great-grandparent, great-great-grandfather, great-great-great-granddaughter, great-great-grandniece ...
// Each extra "great" adds one more generation (one more "parent" or "child" step).
const GREAT_BASES = {
    grandfather: ["parent", "father"],
    grandmother: ["parent", "mother"],
    grandparent: ["parent", "parent"],
    grandson: ["child", "son"],
    granddaughter: ["child", "daughter"],
    grandchild: ["child", "child"],
    grandnephew: ["sibling", "child", "son"],
    grandniece: ["sibling", "child", "daughter"]
};
const MAX_GREATS = 5;

for (let greats = 1; greats <= MAX_GREATS; greats++) {
    for (const [base, steps] of Object.entries(GREAT_BASES)) {
        const name = "great-".repeat(greats) + base;
        if (RELATIONSHIP_MAP[name]) continue;

        const up = steps[0] === "parent";
        const extra = Array(greats).fill(up ? "parent" : "child");
        // nephew/niece lines start with "sibling": add the extra generations after it
        const path = steps[0] === "sibling"
            ? [steps[0], ...extra, ...steps.slice(1)]
            : [...extra, ...steps];

        RELATIONSHIP_MAP[name] = [path];
    }
}

module.exports = { RELATIONSHIP_MAP };