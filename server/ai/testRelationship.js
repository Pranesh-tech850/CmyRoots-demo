require("dotenv").config();

const {
    findRelationship
} = require("./familyTools");

async function test() {

    const username = "Balaji";

    const names = [
        "Lakshmi",
        "Ajithkumar",
        "Balajiii",
        "Guru",
        "Praneshwar M B",
        "Nila",
        "PriyaPranesh",
        "UnknownPerson"
    ];

    try {

        for (const name of names) {

            console.log("\n========================");
            console.log("Person:", name);

            const result = await findRelationship(
                username,
                name
            );

            console.log(JSON.stringify(result, null, 2));
        }

    } catch (error) {

        console.error("Test failed:", error.message);
        process.exitCode = 1;

    } finally {

        process.exit(process.exitCode || 0);
    }
}

test();