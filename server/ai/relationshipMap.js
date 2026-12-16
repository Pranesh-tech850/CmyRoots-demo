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

module.exports = { RELATIONSHIP_MAP };