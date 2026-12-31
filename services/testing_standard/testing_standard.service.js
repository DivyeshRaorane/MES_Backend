import pool from "../../db/postgres.js";

// List testing standards, with optional filters by qa_testing and is_active.
export const getTestingStandardsS = async ({ qa_testing = null, is_active = null } = {}) => {
    const params = [];
    let query = `SELECT testing_standard_id, testing_standard, qa_testing, is_active, created_at
                 FROM testing_standard WHERE 1=1`;

    if (qa_testing) { params.push(qa_testing); query += ` AND qa_testing = $${params.length}`; }
    if (is_active === true || is_active === false) { params.push(is_active); query += ` AND is_active = $${params.length}`; }

    query += ` ORDER BY qa_testing ASC, testing_standard ASC`;

    const result = await pool.query(query, params);
    return result.rows;
};
