require("dotenv").config();

const {
    findRelationByPath
} = require("./familyTools");

async function test() {

    const username = "Balaji";

    const paths = [
        ["sister"],
        ["sister", "son"],
        ["sister", "husband"],
        ["sister", "father"],
        ["sister", "father", "father"],
        ["brother", "son", "son", "son", "son"]
    ];

    try {

        for (const path of paths) {

            console.log("\n==========================");

            console.log("Path:", path.join(" -> "));

            const result = await findRelationByPath(
                username,
                path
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