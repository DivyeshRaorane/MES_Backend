import pool from "../../db/postgres.js";
import { checkLengthMismatch } from "../../utils/lengthCheck.js";

/* Floor a length DOWN to the nearest multiple of `step` (e.g. 2.1 / 4.2).
   The +1e-9 epsilon guards the exact-multiple case against float error.
   Matches formatStepLength in bobbin_label.service.js. Returns null when the
   input is missing so the frontend renders a blank. */
const floorToStep = (val, step) => {
    if (val === null || val === undefined || val === "") return null;
    const num = Number(val);
    if (Number.isNaN(num)) return null;
    const floored = Math.floor(num / step + 1e-9) * step;
    return Number(floored.toFixed(6));
};

/* ──────────────────────────────────────────────────────────────
   Dispatch Scan lookup.
   Flow:
     1. bobbin_no must exist in bobbin_entries   → else 404 "Bobbin not found"
     2. that row's is_qc_out must be TRUE         → else 400 "Bobbin is not QC Out"
     3. return bobbin_entries fields + qc_entry params (pmd_1310 AS pmd)
   ────────────────────────────────────────────────────────────── */
export const getDispatchScanS = async (bobbin_no) => {
    const query = `
        SELECT
            b.bobbin_no,
            b.fid                  AS bobbin_fid,
            b.fiber_length,
            b.optical_length,
            b.fiber_color,
            b.product_type,
            b.final_grade,
            b.is_qc_out,
            b.dispatch_status,
            q.avg_lsa_atn_1310,
            q.avg_lsa_atn_1550,
            q.avg_lsa_atn_1625,
            q.avg_lsa_atn_1383,
            q.cut_off_top,
            q.mfd_1310_top,
            q.clad_dia_top,
            q.core_dia_top,
            q.core_clad_concentricity_top,
            q.clad_ovality_top,
            q.primary_coating_dia_top,
            q.secondary_coating_dia_top,
            q.primary_coating_concentricity_top,
            q.secondary_coating_concentricity_top,
            q.coating_ovality_top,
            q.fiber_curl_top,
            q.zero_disp_wave,
            q.slope_zero_disp,
            q.disp_1550,
            q.disp_1625,
            q.pmd_1310             AS pmd
        FROM bobbin_entries b
        LEFT JOIN qc_entry q ON b.fid = q.bobbin_fid
        WHERE b.bobbin_no = $1
        LIMIT 1
    `;

    const result = await pool.query(query, [bobbin_no]);

    // Step 1 — bobbin must exist
    if (result.rows.length === 0) {
        return { success: false, status: 404, message: "Bobbin not found" };
    }

    const row = result.rows[0];

    // Step 2 — must be QC Out
    if (row.is_qc_out !== true) {
        return { success: false, status: 400, message: "Bobbin is not QC Out" };
    }

    // Step 3 — must be available for dispatch (dispatch_status = 'NO')
    if (row.dispatch_status !== "NO") {
        return {
            success: false,
            status: 400,
            message: `Bobbin not available for dispatch (status: ${row.dispatch_status})`,
        };
    }

    // Step 4 — length mismatch (optical vs PT length), same rule as qc_grade.
    // Missing length is treated as a mismatch too (cannot verify → block).
    const lengthMismatch = checkLengthMismatch(row.fiber_length, row.optical_length);
    if (lengthMismatch) {
        return {
            success: false,
            status: 400,
            length_mismatch: true,
            message: lengthMismatch.message,
            length_check: lengthMismatch,
        };
    }

    // Step 5 — build response
    const data = {
        // From bobbin_entries
        bobbin_no: row.bobbin_no,
        bobbin_fid: row.bobbin_fid,
        fiber_length: row.fiber_length,
        optical_length: row.optical_length,
        // fiber_length floored to 2.1 / 4.2 multiples ("set lengths")
        set_length_21: floorToStep(row.fiber_length, 2.1),
        set_length_42: floorToStep(row.fiber_length, 4.2),
        fiber_color: row.fiber_color,
        product_type: row.product_type,
        final_grade: row.final_grade,
        // From qc_entry
        avg_lsa_atn_1310: row.avg_lsa_atn_1310,
        avg_lsa_atn_1550: row.avg_lsa_atn_1550,
        avg_lsa_atn_1625: row.avg_lsa_atn_1625,
        avg_lsa_atn_1383: row.avg_lsa_atn_1383,
        cut_off_top: row.cut_off_top,
        mfd_1310_top: row.mfd_1310_top,
        clad_dia_top: row.clad_dia_top,
        core_dia_top: row.core_dia_top,
        core_clad_concentricity_top: row.core_clad_concentricity_top,
        clad_ovality_top: row.clad_ovality_top,
        primary_coating_dia_top: row.primary_coating_dia_top,
        secondary_coating_dia_top: row.secondary_coating_dia_top,
        primary_coating_concentricity_top: row.primary_coating_concentricity_top,
        secondary_coating_concentricity_top: row.secondary_coating_concentricity_top,
        coating_ovality_top: row.coating_ovality_top,
        fiber_curl_top: row.fiber_curl_top,
        zero_disp_wave: row.zero_disp_wave,
        slope_zero_disp: row.slope_zero_disp,
        disp_1550: row.disp_1550,
        disp_1625: row.disp_1625,
        pmd: row.pmd,
    };

    return { success: true, data };
};

/* ──────────────────────────────────────────────────────────────
   Dispatch Scan — PER-USER DRAFT list (table: dispatch_scan_draft)

   Each operator keeps their OWN scanned list, scoped by scanned_by
   (their emp_id from the auth token): every bobbin scanned is saved
   here so the screen can be rehydrated after navigation / refresh,
   and each user only sees the bobbins they scanned, in scan sequence.
   This screen is view-only (no dispatch), so the same bobbin may
   appear in more than one operator's list.
   Requires db/sql/dispatch_scan_draft.sql (and the
   alter_dispatch_scan_draft_add_scanned_by.sql migration) to be applied.
   ────────────────────────────────────────────────────────────── */

// Insert a bobbin into the caller's draft list. Re-scanning a bobbin the
// same user already has is a harmless no-op (ON CONFLICT DO NOTHING).
export const saveDispatchScanDraftS = async (bobbin_no, scanned_by) => {
    await pool.query(
        `INSERT INTO dispatch_scan_draft (bobbin_no, scanned_by)
         VALUES ($1, $2)
         ON CONFLICT (bobbin_no, scanned_by) DO NOTHING`,
        [bobbin_no, scanned_by]
    );
    return { success: true };
};

// The caller's saved bobbins in scan sequence (oldest first).
export const getDispatchScanDraftS = async (scanned_by) => {
    const result = await pool.query(
        `SELECT bobbin_no FROM dispatch_scan_draft
         WHERE scanned_by = $1
         ORDER BY id ASC`,
        [scanned_by]
    );
    return { success: true, data: result.rows.map((r) => r.bobbin_no) };
};

// Remove a single bobbin from the caller's list (row delete / stale cleanup).
export const deleteDispatchScanDraftS = async (bobbin_no, scanned_by) => {
    await pool.query(
        `DELETE FROM dispatch_scan_draft WHERE bobbin_no = $1 AND scanned_by = $2`,
        [bobbin_no, scanned_by]
    );
    return { success: true };
};

// Clear the caller's whole list (Clear button).
export const clearDispatchScanDraftS = async (scanned_by) => {
    await pool.query(`DELETE FROM dispatch_scan_draft WHERE scanned_by = $1`, [scanned_by]);
    return { success: true };
};
