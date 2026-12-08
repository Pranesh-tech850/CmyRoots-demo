require("dotenv").config();

const {
    getFamilyContext,
    getFamilyMembers,
    getFamilyCount
} = require("./familyTools");


async function test() {

    try {

        const username = "Balaji";

        const context = await getFamilyContext(username);

        console.log("\n===== LOGGED IN USER =====");

        console.log(context.viewerId);

        console.log("\n===== FAMILY MEMBERS =====");

        const members = await getFamilyMembers(username);

        console.table(members);

        console.log("\n===== FAMILY COUNT =====");

        const count = await getFamilyCount(username);

        console.log("Total relatives:", count);

        console.log("\n===== RELATIONSHIPS =====");

        console.table(context.relationships);

    } catch (error) {

        console.error("Test failed:", error.message);

    } finally {

        process.exit(0);
    }
}

test();