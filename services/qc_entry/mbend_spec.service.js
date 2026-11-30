import pool from "../../db/postgres.js";

export const MBEND_SPEC_COLUMNS = [
    'm_100t_50mm_1550', 'm_100t_50mm_1310', 'm_100t_50mm_1625',
    'm_100t_60mm_1550', 'm_100t_60mm_1310', 'm_100t_60mm_1625',
    'm_1t_32mm_1550', 'm_1t_32mm_1310', 'm_1t_32mm_1625',
    'm_10t_30mm_1550', 'm_10t_30mm_1310', 'm_10t_30mm_1625',
    'm_1t_20mm_1550', 'm_1t_20mm_1310', 'm_1t_20mm_1625',
    'm_1t_15mm_1550', 'm_1t_15mm_1310', 'm_1t_15mm_1625',
    'm_1t_10mm_1550', 'm_1t_10mm_1310', 'm_1t_10mm_1625',
];

const validationError = (message) => {
    const err = new Error(message);
    err.statusCode = 400;
    return err;
};

// null / undefined / '' -> null, otherwise a finite number (or throws).
const toNumberOrNull = (value, label) => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    if (!Number.isFinite(n)) throw validationError(`${label} must be a number`);
    return n;
};

export const getMbendSpecS = async () => {
    const result = await pool.query(
        `SELECT column_name, min_value, max_value, is_mandatory, updated_by, updated_at FROM mbend_spec`
    );
    const order = (c) => MBEND_SPEC_COLUMNS.indexOf(c);
    return result.rows
        .map(r => ({
            ...r,
            min_value: r.min_value === null ? null : Number(r.min_value),
            max_value: r.max_value === null ? null : Number(r.max_value),
        }))
        .sort((a, b) => order(a.column_name) - order(b.column_name));
};

// specs: [{ column_name, min_value, max_value, is_mandatory }]
// All rows are validated first; nothing is written if any row is invalid.
export const upsertMbendSpecS = async (specs, updated_by = null) => {
    if (!Array.isArray(specs) || specs.length === 0) {
        throw validationError("specs must be a non-empty array");
    }

    const cleaned = specs.map((s, i) => {
        const label = `specs[${i}]`;
        if (!s || !MBEND_SPEC_COLUMNS.includes(s.column_name)) {
            throw validationError(`${label}.column_name is invalid`);
        }
        if (typeof s.is_mandatory !== 'boolean') {
            throw validationError(`${label}.is_mandatory must be true or false`);
        }
        const min_value = toNumberOrNull(s.min_value, `${label}.min_value`);
        const max_value = toNumberOrNull(s.max_value, `${label}.max_value`);
        if (min_value !== null && max_value !== null && min_value > max_value) {
            throw validationError(`${label}: min_value cannot be greater than max_value`);
        }
        if (s.is_mandatory && min_value === null && max_value === null) {
            throw validationError(`${label}: a mandatory column needs a min_value or max_value`);
        }
        return { column_name: s.column_name, min_value, max_value, is_mandatory: s.is_mandatory };
    });

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        for (const s of cleaned) {
            await client.query(
                `INSERT INTO mbend_spec (column_name, min_value, max_value, is_mandatory, updated_by, updated_at)
                 VALUES ($1, $2, $3, $4, $5, NOW())
                 ON CONFLICT (column_name) DO UPDATE
                 SET min_value = EXCLUDED.min_value,
                     max_value = EXCLUDED.max_value,
                     is_mandatory = EXCLUDED.is_mandatory,
                     updated_by = EXCLUDED.updated_by,
                     updated_at = NOW()`,
                [s.column_name, s.min_value, s.max_value, s.is_mandatory, updated_by]
            );
        }
        await client.query("COMMIT");
        return cleaned.length;
    } catch (err) {
        await client.query("ROLLBACK");
        throw err;
    } finally {
        client.release();
    }
};

// Checks a sample's MBend values against the mandatory spec rows.
//  - non-mandatory rows are ignored
//  - a NULL value in a mandatory column is a violation
//  - min/max are inclusive; a null min or max means no limit on that side
// Returns { valid, violations: [{ column, value, min, max, reason }] }
export const validateSampleAgainstSpec = (sampleData, specRows) => {
    const violations = [];

    for (const spec of specRows) {
        if (spec.is_mandatory !== true) continue;

        const raw = sampleData[spec.column_name];
        const value = Number(raw);
        const min = spec.min_value === null || spec.min_value === undefined ? null : Number(spec.min_value);
        const max = spec.max_value === null || spec.max_value === undefined ? null : Number(spec.max_value);

        if (raw === null || raw === undefined || raw === '') {
            violations.push({ column: spec.column_name, value: null, min, max, reason: 'missing (mandatory)' });
        } else if (!Number.isFinite(value)) {
            violations.push({ column: spec.column_name, value: raw, min, max, reason: 'not numeric' });
        } else if (min !== null && value < min) {
            violations.push({ column: spec.column_name, value, min, max, reason: 'below min' });
        } else if (max !== null && value > max) {
            violations.push({ column: spec.column_name, value, min, max, reason: 'above max' });
        }
    }

    return { valid: violations.length === 0, violations };
};
