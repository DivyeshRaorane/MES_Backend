import pool from "../../db/postgres.js";

/**
 * Fiber Details lookup.
 *
 * Wraps the PostgreSQL function `fn_bobbin_all_details(text[])`, which returns
 * one row of full bobbin + QC details per bobbin_no (NULL qc columns when a
 * bobbin has no qc_entry row). The function already orders its output by the
 * position of each bobbin in the input array.
 *
 * @param {string[]} bobbinNos  List of bobbin numbers to look up.
 * @returns {Promise<{ rows: object[], requested: string[], found: string[], missing: string[] }>}
 */
export const getBobbinAllDetailsS = async (bobbinNos) => {
    // Normalise: coerce to string, trim, drop blanks, de-duplicate (keep order).
    const seen = new Set();
    const cleaned = [];
    for (const raw of Array.isArray(bobbinNos) ? bobbinNos : [bobbinNos]) {
        const val = String(raw ?? "").trim();
        if (!val || seen.has(val)) continue;
        seen.add(val);
        cleaned.push(val);
    }

    if (cleaned.length === 0) {
        return { rows: [], requested: [], found: [], missing: [] };
    }

    const result = await pool.query(
        `SELECT * FROM fn_bobbin_all_details($1::text[])`,
        [cleaned]
    );

    const rows = result.rows;
    const found = rows.map((r) => String(r.bobbin_no));
    const foundSet = new Set(found);
    const missing = cleaned.filter((b) => !foundSet.has(b));

    return { rows, requested: cleaned, found, missing };
};
