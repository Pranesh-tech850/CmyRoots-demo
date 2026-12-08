require("dotenv").config();

const {
    findRelationByLabel,
    findRelationByPath
} = require("./familyTools");

const {
    formatConnections
} = require("./connectionFormatter");

async function test() {

    const username = "Balaji";

    const brotherInLaw = await findRelationByLabel(
        username,
        "brother-in-law"
    );

    console.log("\nBrother-in-law connection:");

    console.log(JSON.stringify(
        formatConnections(
            "FIND_RELATION_BY_LABEL",
            brotherInLaw
        ),
        null,
        2
    ));

    const complexRelation = await findRelationByPath(
        username,
        ["sister", "father", "father"]
    );

    console.log("\nComplex relationship connection:");

    console.log(JSON.stringify(
        formatConnections(
            "FIND_RELATION_BY_PATH",
            complexRelation
        ),
        null,
        2
    ));
}

test()
    .then(() => process.exit(0))
    .catch(error => {
        console.error(error);
        process.exit(1);
    });