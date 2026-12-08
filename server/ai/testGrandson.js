require("dotenv").config();

const {
    getFamilyContext,
    findRelationByLabel,
    findRelationByPath,
    findRelationship
} = require("./familyTools");

const { detectIntent } = require("./intentRouter");

async function test() {

    const username = "Praneshwar M B";

    console.log("\n===== INTENT DETECTION =====");

    console.log(detectIntent("Who is my grandson?"));

    console.log("\n===== VISIBLE FAMILY MEMBERS =====");

    const context = await getFamilyContext(username);

    console.log(context.persons);

    console.log("\n===== STORED RELATIONSHIPS =====");

    console.log(context.relationships);

    console.log("\n===== GRANDSON BY LABEL =====");

    console.log(JSON.stringify(
        await findRelationByLabel(username, "grandson"),
        null,
        2
    ));

    console.log("\n===== GRANDSON BY PATH =====");

    console.log(JSON.stringify(
        await findRelationByPath(username, ["child", "son"]),
        null,
        2
    ));

    console.log("\n===== BALAJI BY NAME =====");

    console.log(JSON.stringify(
        await findRelationship(username, "Balaji"),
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