require("dotenv").config();

const {
    findRelationByLabel
} = require("./familyTools");

async function test() {

    const username = "Balaji";

    const relations = [
        "mother-in-law",
        "father-in-law",
        "brother-in-law",
        "sister-in-law",
        "grandfather",
        "grandmother",
        "uncle",
        "aunt",
        "nephew",
        "niece",
        "cousin"
    ];

    for (const relation of relations) {

        console.log("\nRelationship:", relation);

        const result = await findRelationByLabel(
            username,
            relation
        );

        console.log(JSON.stringify(result, null, 2));
    }
}

test()
    .then(() => process.exit(0))
    .catch(error => {
        console.error(error);
        process.exit(1);
    });