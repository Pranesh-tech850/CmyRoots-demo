const { pool } = require("./db");

async function readState(client) {
    if (!client) {
        const connection = await pool.connect();
        try {
            await connection.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
            const state = await readState(connection);
            await connection.query("COMMIT");
            return state;
        } catch (error) {
            await connection.query("ROLLBACK").catch(() => {});
            throw error;
        } finally {
            connection.release();
        }
    }


    const metadata = await client.query(
        "SELECT * FROM family_tree_metadata WHERE id = 1"
    );

   const persons = await client.query(
    "SELECT * FROM family_persons WHERE is_deleted = FALSE"
);

    const relationships = await client.query(
        "SELECT * FROM family_relationships"
    );

    const requests = await client.query(
        `SELECT r.* FROM relationship_requests r
         JOIN family_persons f ON f.id = r.from_id AND NOT f.is_deleted
         JOIN family_persons s ON s.id = r.subject_id AND NOT s.is_deleted
         LEFT JOIN family_persons t ON t.id = r.to_id
         WHERE r.to_id IS NULL OR t.is_deleted = FALSE`
    );

    const decisions = await client.query(
        `SELECT d.* FROM suggestion_decisions d
         JOIN family_persons v ON v.id = d.viewer_id AND NOT v.is_deleted
         JOIN family_persons p ON p.id = d.person_id AND NOT p.is_deleted`
    );

    if (!metadata.rows.length) {
        throw new Error("Family tree metadata not initialized");
    }

    const state = {
        version: Number(metadata.rows[0].version),
        dismissed: metadata.rows[0].dismissed || [],
        persons: {},
        relationships: [],
        requests: [],
        views: {}
    };

    // Persons
    for (const row of persons.rows) {
        state.persons[row.id] = {
            id: row.id,
            name: row.name,
            email: row.email,
            gender: row.gender,
            pendingEmail: row.pending_email
        };
    }

    // Relationships
    for (const row of relationships.rows) {
        state.relationships.push({
            id: row.id,
            type: row.type,
            a: row.person_a,
            b: row.person_b
        });
    }

    // Relationship requests
    for (const row of requests.rows) {
        state.requests.push({
            id: row.id,
            token: row.token,
            fromId: row.from_id,
            subjectId: row.subject_id,
            toId: row.to_id,
            toEmail: row.to_email,
            toName: row.to_name,
            toPersonId: row.to_person_id,
            relation: row.relation,
            status: row.status,

            createdAt: row.created_at
                ? new Date(row.created_at).getTime()
                : null,

            expiresAt: row.expires_at
                ? new Date(row.expires_at).getTime()
                : null,

            respondedAt: row.responded_at
                ? new Date(row.responded_at).getTime()
                : null
        });
    }

    // Suggestion decisions
    for (const row of decisions.rows) {

        const viewerId = row.viewer_id;

        if (!state.views[viewerId]) {
            state.views[viewerId] = {
                accepted: [],
                ignored: [],
                ignoredSpouses: [],
                ignoredChildren: []
            };
        }

        const view = state.views[viewerId];

        if (row.suggestion_type === "person") {

            if (row.decision === "accepted") {
                view.accepted.push(row.person_id);
            } else if (row.decision === "ignored") {
                view.ignored.push(row.person_id);
            }
        }

        if (
            row.suggestion_type === "spouse" &&
            row.decision === "ignored"
        ) {
            view.ignoredSpouses.push(row.person_id);
        }

        if (
            row.suggestion_type === "child" &&
            row.decision === "ignored"
        ) {
            view.ignoredChildren.push(row.person_id);
        }
    }

    return state;
}

function getDecisions(state) {

    const decisions = new Map();

    for (const [viewerId, view] of Object.entries(state.views || {})) {

        const groups = [
            ["person", "accepted", view.accepted],
            ["person", "ignored", view.ignored],
            ["spouse", "ignored", view.ignoredSpouses],
            ["child", "ignored", view.ignoredChildren]
        ];

        for (const [type, decision, persons] of groups) {

            for (const personId of persons || []) {

                if (
                    viewerId === personId ||
                    !state.persons[viewerId] ||
                    !state.persons[personId]
                ) {
                    continue;
                }

                const key = JSON.stringify([
                    viewerId,
                    personId,
                    type
                ]);

                decisions.set(key, {
                    viewerId,
                    personId,
                    type,
                    decision
                });
            }
        }
    }

    return decisions;
}


async function writeState(client, state, previousState) {

    // 1. Insert or update family persons
    for (const person of Object.values(state.persons)) {

        const previous = previousState.persons[person.id];

        if (
            previous &&
            JSON.stringify(previous) === JSON.stringify(person)
        ) {
            continue;
        }

        await client.query(`
            INSERT INTO family_persons (
                id,
                user_id,
                name,
                email,
                gender,
                pending_email,
                is_deleted
            )
            VALUES (
                $1,
                (
                    SELECT id FROM users
                    WHERE LOWER(username) = LOWER($2)
                    AND $1 LIKE 'user:%'
                ),
                $2, $3, $4, $5, FALSE
            )
            ON CONFLICT (id)
            DO UPDATE SET
                user_id = EXCLUDED.user_id,
                name = EXCLUDED.name,
                email = EXCLUDED.email,
                gender = EXCLUDED.gender,
                pending_email = EXCLUDED.pending_email,
                is_deleted = FALSE
        `, [
            person.id,
            person.name,
            person.email || null,
            person.gender || null,
            person.pendingEmail || null
        ]);
    }

    // 2. Remove deleted relationships
    const currentRelationshipIds = new Set(
        state.relationships.map(r => r.id)
    );

    for (const relationship of previousState.relationships) {

        if (!currentRelationshipIds.has(relationship.id)) {

            await client.query(`
                DELETE FROM family_relationships
                WHERE id = $1
            `, [relationship.id]);
        }
    }

    
   // 3. Insert or update relationships

const previousRelationships = new Map(
    previousState.relationships.map(r => [r.id, r])
);

for (const relationship of state.relationships) {

    const previous = previousRelationships.get(
        relationship.id
    );

    if (
        previous &&
        JSON.stringify(previous) ===
        JSON.stringify(relationship)
    ) {
        continue;
    }

    await client.query(`
        INSERT INTO family_relationships (
            id,
            person_a,
            person_b,
            type
        )
        VALUES ($1, $2, $3, $4)

        ON CONFLICT (id)
        DO UPDATE SET
            person_a = EXCLUDED.person_a,
            person_b = EXCLUDED.person_b,
            type = EXCLUDED.type
    `, [
        relationship.id,
        relationship.a,
        relationship.b,
        relationship.type
    ]);
}
    // 4. Soft delete removed persons
    for (const id of Object.keys(previousState.persons)) {

        if (!state.persons[id]) {

            await client.query(`
                UPDATE family_persons
                SET is_deleted = TRUE
                WHERE id = $1
            `, [id]);
        }
    }

    
// 5. Insert or update relationship requests

const currentRequestIds = new Set(state.requests.map(r => r.id));
for (const old of previousState.requests) {
    if (!currentRequestIds.has(old.id) && old.status === "pending") {
        await client.query(`UPDATE relationship_requests
            SET status = 'cancelled', responded_at = NOW()
            WHERE id = $1 AND status = 'pending'`, [old.id]);
    }
}

const previousRequests = new Map(
    previousState.requests.map(r => [r.id, r])
);

for (const request of state.requests) {

    const previous = previousRequests.get(request.id);

    // Skip unchanged requests
    if (
        previous &&
        JSON.stringify(previous) === JSON.stringify(request)
    ) {
        continue;
    }

    await client.query(`
        INSERT INTO relationship_requests (
            id,
            token,
            from_id,
            subject_id,
            to_id,
            to_email,
            to_name,
            to_person_id,
            relation,
            status,
            created_at,
            expires_at,
            responded_at
        )
        VALUES (
            $1, $2, $3, $4, $5, $6, $7,
            $8, $9, $10, $11, $12, $13
        )
        ON CONFLICT (id)
        DO UPDATE SET
            from_id = EXCLUDED.from_id,
            subject_id = EXCLUDED.subject_id,
            to_id = EXCLUDED.to_id,
            to_email = EXCLUDED.to_email,
            to_name = EXCLUDED.to_name,
            to_person_id = EXCLUDED.to_person_id,
            relation = EXCLUDED.relation,
            status = EXCLUDED.status,
            expires_at = EXCLUDED.expires_at,
            responded_at = EXCLUDED.responded_at
    `, [
        request.id,
        request.token,
        request.fromId,
        request.subjectId,
        request.toId || null,
        request.toEmail || null,
        request.toName || null,
        request.toPersonId || null,
        request.relation,
        request.status,

        new Date(request.createdAt ?? Date.now()),

        request.expiresAt
            ? new Date(request.expiresAt)
            : null,

        request.respondedAt
            ? new Date(request.respondedAt)
            : null
    ]);
}
    

    // 6. Save suggestion decisions

const oldDecisions = getDecisions(previousState);
const newDecisions = getDecisions(state);

// Remove decisions cleared by existing relationship logic
for (const [key, old] of oldDecisions) {

    if (!newDecisions.has(key)) {

        await client.query(`
            DELETE FROM suggestion_decisions
            WHERE viewer_id = $1
            AND person_id = $2
            AND suggestion_type = $3
        `, [
            old.viewerId,
            old.personId,
            old.type
        ]);
    }
}

// Insert or update decisions
for (const [key, current] of newDecisions) {

    const previous = oldDecisions.get(key);

    if (
        previous &&
        previous.decision === current.decision
    ) {
        continue;
    }

    await client.query(`
        INSERT INTO suggestion_decisions (
            viewer_id,
            person_id,
            suggestion_type,
            decision,
            decided_at
        )
        VALUES ($1, $2, $3, $4, NOW())

        ON CONFLICT (
            viewer_id,
            person_id,
            suggestion_type
        )
        DO UPDATE SET
            decision = EXCLUDED.decision,
            decided_at = NOW()
    `, [
        current.viewerId,
        current.personId,
        current.type,
        current.decision
    ]);
}

    
    // Clear inactive decisions and cancel invitations involving deleted persons.
await client.query(`DELETE FROM suggestion_decisions d
    WHERE EXISTS (SELECT 1 FROM family_persons p WHERE p.is_deleted
        AND (p.id = d.viewer_id OR p.id = d.person_id))`);
await client.query(`UPDATE relationship_requests r
    SET status = 'cancelled', responded_at = NOW()
    WHERE r.status = 'pending' AND EXISTS (
        SELECT 1 FROM family_persons p WHERE p.is_deleted
        AND p.id IN (r.from_id, r.subject_id, r.to_id))`);

// 7. Update family tree metadata

await client.query(`
    UPDATE family_tree_metadata
    SET version = $1,
        dismissed = $2::jsonb
    WHERE id = 1
`, [
    state.version,
    JSON.stringify(state.dismissed || [])
]);
}

async function commit(fn) {
    let client;

    try {
        client = await pool.connect();
        await client.query("BEGIN");

        // Prevent simultaneous family tree updates
        await client.query(`
            SELECT id
            FROM family_tree_metadata
            WHERE id = 1
            FOR UPDATE
        `);

        const state = await readState(client);

        const previousState = structuredClone(state);

        const result = await fn(state);

        if (typeof result === "string") {
            await client.query("ROLLBACK");

            return {
                ok: false,
                error: result
            };
        }

        state.version += 1;

        await writeState(client, state, previousState);

        await client.query("COMMIT");

        return {
            ok: true,
            data: result
        };

    } catch (error) {

        if (client) await client.query("ROLLBACK").catch(() => {});

        console.error("Family tree update failed:", error);

        return {
            ok: false,
            error: "Could not update the family tree"
        };

    } finally {
        if (client) client.release();
    }
}
module.exports = {
    readState,
    commit
};