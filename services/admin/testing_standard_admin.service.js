import pool from "../../db/postgres.js";

const STD_MAX = 150;
const VALID_CATEGORIES = ['Temperature', 'TRH', 'HTHA', 'Water Immersion', 'Accelerated Ageing', 'Hot Water'];
const RETURN_COLUMNS = "testing_standard_id, testing_standard, qa_testing, is_active, created_at";

const httpError = (status, message) => Object.assign(new Error(message), { status });

const normalizeStandard = (value) => {
    const s = typeof value === "string" ? value.trim() : "";
    if (!s) throw httpError(400, "Testing standard is required");
    if (s.length > STD_MAX) throw httpError(400, `Testing standard must be at most ${STD_MAX} characters`);
    return s;
};

const normalizeCategory = (value) => {
    const c = typeof value === "string" ? value.trim() : "";
    if (!c) throw httpError(400, "QA testing category is required");
    if (!VALID_CATEGORIES.includes(c)) throw httpError(400, "Invalid QA testing category");
    return c;
};

const normalizeIsActive = (value) => {
    if (value === true || value === "true") return true;
    if (value === false || value === "false") return false;
    throw httpError(400, "is_active must be true or false");
};

const parseId = (value) => {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) throw httpError(400, "Invalid testing standard id");
    return id;
};

// One standard per (category, name). excludeId: ignore this row (used on update).
const assertUnique = async (standard, category, excludeId = null) => {
    const dup = await pool.query(
        `SELECT 1 FROM testing_standard
         WHERE qa_testing = $1 AND LOWER(TRIM(testing_standard)) = LOWER($2)
           AND ($3::int IS NULL OR testing_standard_id <> $3::int)
         LIMIT 1`,
        [category, standard, excludeId]
    );
    if (dup.rows.length > 0) throw httpError(409, "This standard already exists for the selected category");
};

export const createTestingStandardAdminS = async (data = {}) => {
    const testing_standard = normalizeStandard(data.testing_standard);
    const qa_testing = normalizeCategory(data.qa_testing);

    await assertUnique(testing_standard, qa_testing);

    const result = await pool.query(
        `INSERT INTO testing_standard (testing_standard, qa_testing)
         VALUES ($1, $2)
         RETURNING ${RETURN_COLUMNS}`,
        [testing_standard, qa_testing]
    );
    return result.rows[0];
};

// Partial update: testing_standard, qa_testing, is_active. id / created_at / unknown keys ignored.
export const updateTestingStandardAdminS = async (idParam, data = {}) => {
    const testing_standard_id = parseId(idParam);

    const updates = {};
    if ("testing_standard" in data) updates.testing_standard = normalizeStandard(data.testing_standard);
    if ("qa_testing" in data) updates.qa_testing = normalizeCategory(data.qa_testing);
    if ("is_active" in data) updates.is_active = normalizeIsActive(data.is_active);

    const existing = await pool.query(
        `SELECT testing_standard, qa_testing FROM testing_standard WHERE testing_standard_id = $1`,
        [testing_standard_id]
    );
    if (existing.rows.length === 0) throw httpError(404, "Testing standard not found");

    const columns = Object.keys(updates);
    if (columns.length === 0) throw httpError(400, "No fields to update");

    // Re-check uniqueness against the resulting (category, name).
    if ("testing_standard" in updates || "qa_testing" in updates) {
        const finalStd = updates.testing_standard ?? existing.rows[0].testing_standard;
        const finalCat = updates.qa_testing ?? existing.rows[0].qa_testing;
        await assertUnique(finalStd, finalCat, testing_standard_id);
    }

    // Column names come from the fixed list above, never from the request.
    const setClause = columns.map((col, i) => `${col} = $${i + 1}`).join(", ");
    const values = [...columns.map((col) => updates[col]), testing_standard_id];

    const result = await pool.query(
        `UPDATE testing_standard SET ${setClause}
         WHERE testing_standard_id = $${values.length}
         RETURNING ${RETURN_COLUMNS}`,
        values
    );
    return result.rows[0];
};
