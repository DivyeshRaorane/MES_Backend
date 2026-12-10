import pool from "../../db/postgres.js";

// Get all active (non-disabled) break instructions
export const getAllBreakInstructionsS = async () => {
    const result = await pool.query(
        `SELECT * FROM d_break_instruction WHERE disable = false ORDER BY break_instruction`
    );
    return result.rows;
};

// Get a single break instruction by ID
export const getBreakInstructionByIdS = async (break_instruction_id) => {
    const result = await pool.query(
        `SELECT * FROM d_break_instruction WHERE break_instruction_id = $1`,
        [break_instruction_id]
    );
    return result.rows[0];
};

// Create a new break instruction
export const createBreakInstructionS = async (data) => {
    const break_instruction = data.break_instruction?.trim();

    if (!break_instruction) {
        throw new Error("break_instruction is required");
    }

    // Case-insensitive uniqueness check
    const existing = await pool.query(
        `SELECT 1 FROM d_break_instruction WHERE LOWER(break_instruction) = LOWER($1)`,
        [break_instruction]
    );

    if (existing.rows.length > 0) {
        return { duplicate: true, message: "Break instruction already exists" };
    }

    const result = await pool.query(
        `INSERT INTO d_break_instruction (break_instruction) VALUES ($1) RETURNING *`,
        [break_instruction]
    );
    return result.rows[0];
};

// Update a break instruction (text and/or disable)
export const updateBreakInstructionS = async (break_instruction_id, data) => {
    const break_instruction = data.break_instruction?.trim();
    const disable = data.disable;

    if (break_instruction) {
        // Case-insensitive uniqueness check (exclude current ID)
        const existing = await pool.query(
            `SELECT 1 FROM d_break_instruction WHERE LOWER(break_instruction) = LOWER($1) AND break_instruction_id != $2`,
            [break_instruction, break_instruction_id]
        );

        if (existing.rows.length > 0) {
            return { duplicate: true, message: "Break instruction already exists" };
        }
    }

    const result = await pool.query(
        `UPDATE d_break_instruction
         SET break_instruction = COALESCE($1, break_instruction),
             disable = COALESCE($2, disable)
         WHERE break_instruction_id = $3 RETURNING *`,
        [break_instruction || null, disable !== undefined ? disable : null, break_instruction_id]
    );
    return result.rows[0];
};

// Soft delete (set disable = true)
export const deleteBreakInstructionS = async (break_instruction_id) => {
    const result = await pool.query(
        `UPDATE d_break_instruction SET disable = true WHERE break_instruction_id = $1 RETURNING *`,
        [break_instruction_id]
    );
    return result.rows[0];
};
