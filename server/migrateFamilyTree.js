require("dotenv").config();

const fs = require("fs");
const path = require("path");
const { pool } = require("./db");

const DATA_FILE = path.join(
  __dirname,
  "data",
  "family-tree.json"
);

function toDate(value) {
  return value == null ? null : new Date(value);
}

async function migrateFamilyTree() {
  const client = await pool.connect();

  try {
    const state = JSON.parse(
      fs.readFileSync(DATA_FILE, "utf8")
    );

    await client.query("BEGIN");

    // Prevent concurrent changes during migration
    await client.query(`
      LOCK TABLE
        family_persons,
        family_relationships,
        relationship_requests,
        suggestion_decisions
      IN SHARE ROW EXCLUSIVE MODE
    `);

    // Ensure target tables are empty
    const tables = [
      "family_persons",
      "family_relationships",
      "relationship_requests",
      "suggestion_decisions"
    ];

    for (const table of tables) {
      const result = await client.query(
        `SELECT COUNT(*) AS count FROM ${table}`
      );

      if (Number(result.rows[0].count) !== 0) {
        throw new Error(
          `${table} already contains data`
        );
      }
    }

    let personCount = 0;
    let relationshipCount = 0;
    let requestCount = 0;
    let suggestionCount = 0;

    // =====================================
    // 1. MIGRATE FAMILY PERSONS
    // =====================================

    for (const person of Object.values(state.persons)) {
      let userId = null;

      if (person.id.startsWith("user:")) {
        const result = await client.query(
          `SELECT id
           FROM users
           WHERE lower(username) = lower($1)`,
          [person.name]
        );

        userId = result.rows[0]?.id || null;
      }

      await client.query(
        `INSERT INTO family_persons
         (id, user_id, name, email, gender)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          person.id,
          userId,
          person.name,
          person.email || null,
          person.gender || null
        ]
      );

      personCount++;
    }

    // =====================================
    // 2. MIGRATE CONFIRMED RELATIONSHIPS
    // =====================================

    for (const relation of state.relationships) {
      await client.query(
        `INSERT INTO family_relationships
         (id, person_a, person_b, type)
         VALUES ($1, $2, $3, $4)`,
        [
          relation.id,
          relation.a,
          relation.b,
          relation.type
        ]
      );

      relationshipCount++;
    }

    // =====================================
    // 3. MIGRATE RELATIONSHIP REQUESTS
    // =====================================

    for (const request of state.requests) {
      await client.query(
        `INSERT INTO relationship_requests (
          id,
          token,
          from_id,
          subject_id,
          to_id,
          to_email,
          to_name,
          relation,
          status,
          created_at,
          expires_at,
          responded_at
        )
        VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11, $12
        )`,
        [
          request.id,
          request.token,
          request.fromId,
          request.subjectId,
          request.toId || null,
          request.toEmail || null,
          request.toName || null,
          request.relation,
          request.status,
          toDate(request.createdAt),
          toDate(request.expiresAt),
          toDate(request.respondedAt)
        ]
      );

      requestCount++;
    }

    // =====================================
    // 4. MIGRATE SUGGESTION DECISIONS
    // =====================================

    const decisionTypes = [
      {
        key: "accepted",
        type: "person",
        decision: "accepted"
      },
      {
        key: "ignored",
        type: "person",
        decision: "ignored"
      },
      {
        key: "ignoredSpouses",
        type: "spouse",
        decision: "ignored"
      },
      {
        key: "ignoredChildren",
        type: "child",
        decision: "ignored"
      }
    ];

    for (const [viewerId, view] of Object.entries(
      state.views || {}
    )) {
      for (const item of decisionTypes) {
        const persons = new Set(view[item.key] || []);

        for (const personId of persons) {
          await client.query(
            `INSERT INTO suggestion_decisions (
              viewer_id,
              person_id,
              suggestion_type,
              decision,
              decided_at
            )
            VALUES ($1, $2, $3, $4, $5)`,
            [
              viewerId,
              personId,
              item.type,
              item.decision,
              null
            ]
          );

          suggestionCount++;
        }
      }
    }

    // =====================================
    // 5. COMMIT TRANSACTION
    // =====================================

    await client.query("COMMIT");

    console.log("\n==================================");
    console.log("Family tree migration successful");
    console.log("==================================");
    console.log("Persons:", personCount);
    console.log("Relationships:", relationshipCount);
    console.log("Requests:", requestCount);
    console.log("Suggestion decisions:", suggestionCount);
    console.log("==================================\n");

  } catch (error) {
    await client.query("ROLLBACK");

    console.error("Migration failed.");
    console.error(error.message);
    console.error("All database changes rolled back.");

    throw error;

  } finally {
    client.release();
  }
}

migrateFamilyTree()
  .catch(() => {
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });