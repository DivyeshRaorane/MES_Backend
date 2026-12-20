import pool from "../../db/postgres.js";
import { mbendCopyS, MBEND_COLUMNS } from "./mbend_copy.service.js";
import { mfdCableCutoffCalcS } from "./mfd_cable_cutoff.service.js";
import { handleColoredBobbinQcS } from "./colored_bobbin_qc.service.js";
import { getBobbinStatusS } from "../bobbin_status/bobbin_status.service.js";

// Safe, side-effect-free wrapper around getBobbinStatusS.
// Never throws and never alters the existing fetch flow — on any error it
// simply resolves to null so callers can attach it as `data1` without risk.
const safeGetBobbinStatus = async (bobbin_no) => {
    try {
        return await getBobbinStatusS(bobbin_no);
    } catch (statusErr) {
        console.error(`[fetchBobbinQcS] safeGetBobbinStatus error for ${bobbin_no}:`, statusErr.message);
        return null;
    }
};

// MBend pending check — runs on every successful fetch (temp / final / REW alike).
// If pt_entry marks this bobbin full_mbend = true AND every MBend column in
// qc_entry_temp is null/empty, MBend testing has not been done yet.
// Read-only and never throws: on any error it reports "not pending".
const MBEND_PENDING_MESSAGE = "Please make Mbend Testing For This Bobbin";

const checkMbendPending = async (bobbin_no) => {
    try {
        const ptRes = await pool.query(
            `SELECT 1 FROM pt_entry WHERE bobbin_no = $1 AND full_mbend = true LIMIT 1`,
            [bobbin_no]
        );
        if (ptRes.rows.length === 0) return { mbend_pending: false, mbend_message: null };

        const tempRes = await pool.query(
            `SELECT ${MBEND_COLUMNS.join(', ')} FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );
        const row = tempRes.rows[0] || {};
        const anyValue = MBEND_COLUMNS.some(col => {
            const v = row[col];
            return v !== null && v !== undefined && String(v).trim() !== '';
        });

        return anyValue
            ? { mbend_pending: false, mbend_message: null }
            : { mbend_pending: true, mbend_message: MBEND_PENDING_MESSAGE };
    } catch (mbendPendingErr) {
        console.error(`[fetchBobbinQcS] checkMbendPending error for ${bobbin_no}:`, mbendPendingErr.message);
        return { mbend_pending: false, mbend_message: null };
    }
};

// API 1: Fetch bobbin QC data


export const fetchBobbinQcS = async (bobbin_no) => {
    // Step 0: Check bobbin_entries first — if not found, stop immediately
    const bobbinEntryCheck = await pool.query(
        `SELECT bobbin_no FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
        [bobbin_no]
    );
    if (bobbinEntryCheck.rows.length === 0) {
        return { success: false, in_bobbin_entries: false, message: "Bobbin not available." };
    }

    // Additive: fetch fiber_length and fiber_color from bobbin_entries (keyed by bobbin_no)
    // so they can be surfaced as top-level fields in the response data object, alongside optical_length.
    let fiberLengthVal = null;
    let fiberColorVal = null;
    let draw_tower_no = null;
    let pt_machine_no = null;
    let coating_type = null;
    let is_d2 = null; // used for rew_enabled
    try {
        const fiberLengthRes = await pool.query(
            `SELECT fiber_length, fiber_color,tower_no,pt_machine_no, coating_type, is_d2 FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );
        fiberLengthVal = fiberLengthRes.rows[0]?.fiber_length ?? null;
        fiberColorVal = fiberLengthRes.rows[0]?.fiber_color ?? null;
        draw_tower_no = fiberLengthRes.rows[0]?.tower_no ?? null;
        pt_machine_no = fiberLengthRes.rows[0]?.pt_machine_no ?? null;
        coating_type = fiberLengthRes.rows[0]?.coating_type ?? null;
        is_d2 = fiberLengthRes.rows[0]?.is_d2 ?? null;

    } catch (fiberLenErr) {
        console.error(`[fetchBobbinQcS] fiber_length/fiber_color fetch error for ${bobbin_no}:`, fiberLenErr.message);
    }

    // Step 1: If final_grade in qc_entry_temp is set (any value, excluding null/empty), auto-insert into qc_entry if not already done
    const tempCheck = await pool.query(`SELECT * FROM qc_entry_temp WHERE bobbin_no = $1`, [bobbin_no]);
    if (tempCheck.rows[0]) {
        const tempGrade = tempCheck.rows[0].temp_grade;
        const finalGrade = tempCheck.rows[0].final_grade;
        const hasTempGrade = tempGrade !== null && tempGrade !== undefined && String(tempGrade).trim() !== '';
        const hasFinalGrade = finalGrade !== null && finalGrade !== undefined && String(finalGrade).trim() !== '';

        // True when temp's final_grade is REW or FAIL (trimmed, case-insensitive).
        const normalizedFinalGrade = hasFinalGrade ? String(finalGrade).trim().toUpperCase() : '';
        const isRewOrFail = normalizedFinalGrade === 'REW' || normalizedFinalGrade === 'FAIL';

        if (hasFinalGrade) {
            const existsInFinal = await pool.query(`SELECT bobbin_no FROM qc_entry WHERE bobbin_no = $1`, [bobbin_no]);
            // Copy temp -> qc_entry when:
            //   - no qc_entry row exists yet (original behavior), OR
            //   - a qc_entry row already exists but temp's final_grade is REW or FAIL
            //     (REW/FAIL overrides the "already finalized" guard and overwrites the
            //      row via the ON CONFLICT upsert below).
            const notFinalizedYet = existsInFinal.rows.length === 0;
            if (notFinalizedYet || isRewOrFail) {
                // Before freezing temp -> qc_entry, run MBend copy + MAC calc so the
                // values copied into qc_entry reflect the sample bobbin's MBend data and
                // the freshly computed mac_value. mbendCopyS only writes to qc_entry_temp.
                // On a thrown error, log and proceed with the copy (tolerant, like the rest
                // of this flow). If it returns an alert (sample MBend not ready / spec fail /
                // missing mandatory value) we must NOT finalize yet: skip the copy and return
                // the alert so the operator completes MBend on the sample first.
                // Note: mbendCopyS raises these alerts only for product types where MBend is
                // expected (e.g. A1/A2); D-type (G652D250), full_mbend, no-sample etc. return
                // no alert flag and fall through to the normal copy below.
                let mbendResult = null;
                try {
                    mbendResult = await mbendCopyS(bobbin_no);
                } catch (mbendErr) {
                    console.error(`[fetchBobbinQcS] mbendCopyS (finalize) error for ${bobbin_no}:`, mbendErr.message);
                }

                const finalizeBlocked = !!(mbendResult && (mbendResult.mbend_alert || mbendResult.mbend_missing_value || mbendResult.mbend_spec_failed));
                if (finalizeBlocked) {
                    const data1 = await safeGetBobbinStatus(bobbin_no);
                    // Re-fetch temp so the returned data reflects any mac/partial updates mbendCopyS made.
                    const qcTempAlert = await pool.query(`SELECT * FROM qc_entry_temp WHERE bobbin_no = $1`, [bobbin_no]);
                    return {
                        success: true,
                        source: "temp",
                        editable: true,
                        finalize_blocked: true,
                        message: mbendResult.message,
                        mbend_alert: mbendResult.mbend_alert ?? false,
                        mbend_missing_value: mbendResult.mbend_missing_value ?? false,
                        mbend_spec_failed: mbendResult.mbend_spec_failed ?? false,
                        sample_bobbin_no: mbendResult.sample_bobbin_no ?? null,
                        missing_columns: mbendResult.missing_columns,
                        spec_violations: mbendResult.spec_violations,
                        data: { ...qcTempAlert.rows[0], fiber_length: fiberLengthVal, draw_tower_no, pt_machine_no, coating_type, fiber_color: fiberColorVal },
                        data1
                    };
                }

                // Copy qc_entry_temp data into qc_entry.
                // Re-read the temp row AFTER mbendCopyS so the INSERT uses the just-updated
                // MBend values + mac_value (tempCheck was read before mbendCopyS ran).
                const freshTemp = await pool.query(`SELECT * FROM qc_entry_temp WHERE bobbin_no = $1`, [bobbin_no]);
                const tempRow = freshTemp.rows[0] || tempCheck.rows[0];
                const excludeFields = ['created_at', 'updated_at', 'logged_in_user'];
                const columns = Object.keys(tempRow).filter(k => !excludeFields.includes(k));
                const values = columns.map(k => tempRow[k] === '' ? null : tempRow[k]);
                const placeholders = values.map((_, i) => `$${i + 1}`).join(',');
                const updateSet = columns.filter(k => k !== 'bobbin_no').map(k => `${k} = EXCLUDED.${k}`).join(',');

                await pool.query(
                    `INSERT INTO qc_entry (${columns.join(',')}) VALUES (${placeholders})
                     ON CONFLICT (bobbin_no) DO UPDATE SET ${updateSet}`,
                    values
                );

                // Stamp final_grade_date on the qc_entry row we just created
                //await pool.query(
                //    `UPDATE qc_entry SET final_grade_date = NOW() WHERE bobbin_no = $1`,
                //    [bobbin_no]
                //);
            }
        }

        // Sync temp_grade / final_grade into bobbin_entries whenever either is set on scan.
        // Stamp final_grade_date only when a final_grade is present.
        if (hasTempGrade || hasFinalGrade) {
            await pool.query(
                `UPDATE bobbin_entries
                 SET temp_grade = $1,
                     final_grade = $2::text,
                     final_grade_date = CASE WHEN $2::text IS NOT NULL THEN NOW() ELSE final_grade_date END
                 WHERE bobbin_no = $3`,
                [hasTempGrade ? tempGrade : null, hasFinalGrade ? finalGrade : null, bobbin_no]
            );
        }
    }

    // Step 2: Check qc_entry FIRST
    const qcEntry = await pool.query(`SELECT * FROM qc_entry WHERE bobbin_no = $1`, [bobbin_no]);
    if (qcEntry.rows[0]) {
        // Finalized — locked for edit, no MBend/MAC/MFD calc needed here.
        // rew_enabled: true only while final_grade is still null/empty on this
        // qc_entry row — once final_grade is set, everything (including REW) is disabled.
        const qcFinalGrade = qcEntry.rows[0].final_grade;
        const qcHasFinalGrade = qcFinalGrade !== null && qcFinalGrade !== undefined && String(qcFinalGrade).trim() !== '';

        // REW is allowed only when final_grade is empty AND D2 is done.
        // is_d2 false / null (or lookup failed) -> rew_enabled = false.
        const isD2Done = is_d2 === true;
        const rewEnabled = !qcHasFinalGrade && isD2Done;

        const data1 = await safeGetBobbinStatus(bobbin_no);
        const mbendPending = await checkMbendPending(bobbin_no);

        return {
            success: true,
            source: "final",
            editable: false,
            rew_enabled: rewEnabled,
            data: { ...qcEntry.rows[0], fiber_length: fiberLengthVal,draw_tower_no,pt_machine_no,coating_type, fiber_color: fiberColorVal },
            data1,
            ...mbendPending
        };
    }

    // Step 3: Parent copy for colored / rewound bobbins, then check qc_entry_temp.
    // Runs whether or not a qc_entry_temp row already exists: a row may have been
    // created by an earlier test (e.g. one parameter) before the first scan.
    // handleColoredBobbinQcS inserts a new row, or fills ONLY the empty parameters of
    // an existing row — values already on the child bobbin are never replaced.
    // Normal (PT) bobbins return immediately inside it (pt_entry check).
    let coloredResult = null;
    try {
        coloredResult = await handleColoredBobbinQcS(bobbin_no);
    } catch (coloredErr) {
        console.error(`[fetchBobbinQcS] handleColoredBobbinQcS error for ${bobbin_no}:`, coloredErr.message);
    }

    const qcTemp = await pool.query(`SELECT * FROM qc_entry_temp WHERE bobbin_no = $1`, [bobbin_no]);
    if (!qcTemp.rows[0]) {
        // Not colored/rewound, parent data missing, or copy failed — bobbin IS in bobbin_entries,
        // just nothing usable in QC tables. Caller should proceed to PT/rewinding check.
        return { success: false, in_bobbin_entries: true, message: "Record not found." };
    }

    // qc_entry_temp is confirmed available here — sync optical_length into bobbin_entries
    try {
        const opticalLengthVal = qcTemp.rows[0].optical_length === '' ? null : qcTemp.rows[0].optical_length;
        await pool.query(
            `UPDATE bobbin_entries SET optical_length = $2::numeric WHERE bobbin_no = $1`,
            [bobbin_no, opticalLengthVal]
        );
    } catch (opticalErr) {
        console.error(`[fetchBobbinQcS] optical_length sync error for ${bobbin_no}:`, opticalErr.message);
    }

    // Step 4: Only reached when bobbin is in qc_entry_temp (directly, or via colored-bobbin copy) and NOT in qc_entry — editable path.
    // Run MBEnd copy + MAC calc, then MFD/Cable Cutoff calc, before returning.
    try {
        await mbendCopyS(bobbin_no);
    } catch (mbendErr) {
        console.error(`[fetchBobbinQcS] mbendCopyS error for ${bobbin_no}:`, mbendErr.message);
    }

    let mfdResult = null;
    try {
        mfdResult = await mfdCableCutoffCalcS(bobbin_no);
    } catch (mfdErr) {
        console.error(`[fetchBobbinQcS] mfdCableCutoffCalcS error for ${bobbin_no}:`, mfdErr.message);
    }

    // Re-fetch qc_entry_temp so the returned data reflects any values just calculated above
    const qcTempFinal = await pool.query(`SELECT * FROM qc_entry_temp WHERE bobbin_no = $1`, [bobbin_no]);
    
    const data1 = await safeGetBobbinStatus(bobbin_no);
    // Runs after mbendCopyS above, so values copied from the sample bobbin count.
    const mbendPending = await checkMbendPending(bobbin_no);

    return {
        success: true,
        source: "temp",
        editable: true,
        data: { ...qcTempFinal.rows[0], fiber_length: fiberLengthVal,draw_tower_no,pt_machine_no,coating_type, fiber_color: fiberColorVal },
        data1,
        cable_cutoff_mandatory_popup: mfdResult?.cable_cutoff_mandatory_popup ?? false,
        color_dia_alert: coloredResult?.color_dia_alert ?? false,
        color_dia_message: coloredResult?.color_dia_message ?? null,
        color_dia_copied: coloredResult?.color_dia_copied ?? false,
        color_dia_copied_from: coloredResult?.color_dia_copied_from ?? null,
        ...mbendPending
    };
};

// export const fetchBobbinQcS = async (bobbin_no) => {
//     // Step 0: If final_grade in qc_entry_temp is REW or FAIL, auto-insert into qc_entry if not already done
//     const tempCheck = await pool.query(`SELECT * FROM qc_entry_temp WHERE bobbin_no = $1`, [bobbin_no]);
//     if (tempCheck.rows[0]) {
//         const finalGrade = tempCheck.rows[0].final_grade;
//         if (finalGrade === 'REW' || finalGrade === 'FAIL') {
//             const existsInFinal = await pool.query(`SELECT bobbin_no FROM qc_entry WHERE bobbin_no = $1`, [bobbin_no]);
//             if (existsInFinal.rows.length === 0) {
//                 // Copy qc_entry_temp data into qc_entry
//                 const tempRow = tempCheck.rows[0];
//                 const excludeFields = ['created_at', 'updated_at', 'logged_in_user'];
//                 const columns = Object.keys(tempRow).filter(k => !excludeFields.includes(k));
//                 const values = columns.map(k => tempRow[k] === '' ? null : tempRow[k]);
//                 const placeholders = values.map((_, i) => `$${i + 1}`).join(',');
//                 const updateSet = columns.filter(k => k !== 'bobbin_no').map(k => `${k} = EXCLUDED.${k}`).join(',');

//                 await pool.query(
//                     `INSERT INTO qc_entry (${columns.join(',')}) VALUES (${placeholders})
//                      ON CONFLICT (bobbin_no) DO UPDATE SET ${updateSet}`,
//                     values
//                 );
//             }
//         }
//     }

//     // Step 1: Check qc_entry FIRST
//     const qcEntry = await pool.query(`SELECT * FROM qc_entry WHERE bobbin_no = $1`, [bobbin_no]);
//     if (qcEntry.rows[0]) {
//         return { success: true, source: "final", editable: false, data: qcEntry.rows[0] };
//     }

//     // Step 2: Check qc_entry_temp
//     const qcTemp = await pool.query(`SELECT * FROM qc_entry_temp WHERE bobbin_no = $1`, [bobbin_no]);
//     if (!qcTemp.rows[0]) {
//         return { success: false, message: "Record not found." };
//     }

//     // Step 3: Return editable data
//     return { success: true, source: "temp", editable: true, data: qcTemp.rows[0] };
// };

// API 2: Check process completion


export const checkProcessCompletionS = async (bobbin_no) => {
    const result = await pool.query(
        `SELECT is_pv, is_d2, is_h2_after FROM bobbin_entries WHERE bobbin_no = $1`,
        [bobbin_no]
    );

    if (result.rows.length === 0) {
        return { success: false, message: "Bobbin not found in bobbin_entries." };
    }

    const { is_pv, is_d2, is_h2_after } = result.rows[0];
    const is_final_eligible = is_pv === true && is_d2 === true;

    const pending = [];
    if (!is_pv) pending.push("PV");
    if (!is_d2) pending.push("D2");
    if (!is_h2_after) pending.push("H2")

    return { success: true, data: { is_pv, is_d2, is_h2_after, is_final_eligible, pending } };
};

// API 3: Submit QC — action-based logic
export const submitQcEntryS = async (payload) => {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const { bobbin_no, grade, action, remark, reason, no_qc_data } = payload;

        // ═══════════════════════════════════════════
        // CASE: Manual REW for a bobbin that has NO QC data yet
        // (no row in qc_entry_temp or qc_entry). The frontend signals this
        // with no_qc_data === true; we also detect it defensively below.
        // Source bobbin_fid + product_type from bobbin_entries (source of truth),
        // then upsert REW rows into qc_entry_temp and qc_entry.
        // ═══════════════════════════════════════════
        const tempExists = await client.query(
            `SELECT bobbin_no FROM qc_entry_temp WHERE bobbin_no = $1`,
            [bobbin_no]
        );
        const finalExists = await client.query(
            `SELECT bobbin_no FROM qc_entry WHERE bobbin_no = $1`,
            [bobbin_no]
        );
        const hasQcData = tempExists.rows.length > 0 || finalExists.rows.length > 0;

        if (no_qc_data === true || !hasQcData) {
            // Look up the bobbin in bobbin_entries — source of truth for fid/product_type.
            const bobbinRow = await client.query(
                `SELECT fid, product_type FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
                [bobbin_no]
            );

            if (bobbinRow.rows.length === 0) {
                await client.query("ROLLBACK");
                return { success: false, message: "Bobbin not found in bobbin_entries" };
            }

            const { fid: bobbin_fid, product_type } = bobbinRow.rows[0];

            // Upsert qc_entry_temp (idempotent — skip duplicate, refresh on conflict)
            await client.query(
                `INSERT INTO qc_entry_temp (bobbin_no, bobbin_fid, product_type, temp_grade, final_grade, remark, reason)
                 VALUES ($1, $2, $3, 'REW', 'REW', $4, $5)
                 ON CONFLICT (bobbin_no) DO UPDATE
                   SET bobbin_fid   = EXCLUDED.bobbin_fid,
                       product_type = EXCLUDED.product_type,
                       remark       = COALESCE($4, qc_entry_temp.remark),
                       reason       = COALESCE($5, qc_entry_temp.reason),
                       temp_grade   = 'REW',
                       final_grade  = 'REW'`,
                [bobbin_no, bobbin_fid, product_type, remark || null, reason || null]
            );

            // Upsert qc_entry (idempotent — same values)
            await client.query(
                `INSERT INTO qc_entry (bobbin_no, bobbin_fid, product_type, temp_grade, final_grade, remark, reason)
                 VALUES ($1, $2, $3, 'REW', 'REW', $4, $5)
                 ON CONFLICT (bobbin_no) DO UPDATE
                   SET bobbin_fid   = EXCLUDED.bobbin_fid,
                       product_type = EXCLUDED.product_type,
                       remark       = COALESCE($4, qc_entry.remark),
                       reason       = COALESCE($5, qc_entry.reason),
                       temp_grade   = 'REW',
                       final_grade  = 'REW'`,
                [bobbin_no, bobbin_fid, product_type, remark || null, reason || null]
            );

            // Propagate grades to bobbin_entries (mirror existing REW flow).
            await client.query(
                `UPDATE bobbin_entries SET temp_grade = 'REW', final_grade = 'REW' WHERE bobbin_no = $1`,
                [bobbin_no]
            );

            await client.query("COMMIT");

            return { success: true };
        }

        // Block if already in qc_entry (finalized) — normal flow unchanged.
        if (finalExists.rows.length > 0) {
            throw new Error("Final QC has already been completed for this bobbin.");
        }

        // ═══════════════════════════════════════════
        // ACTION: temp_grade (normal grade — only update temp)
        // ═══════════════════════════════════════════
        if (action === 'temp_grade') {
            await client.query(
                `UPDATE qc_entry_temp SET temp_grade = $2, remark = COALESCE($3, remark), reason = COALESCE($4, reason) WHERE bobbin_no = $1`,
                [bobbin_no, grade, remark || null, reason || null]
            );

            await client.query(
                `UPDATE bobbin_entries SET temp_grade = $2 WHERE bobbin_no = $1`,
                [bobbin_no, grade]
            );

            await client.query("COMMIT");
            return { success: true, type: "temp", message: "Temp Grade saved.", grade };
        }

        // ═══════════════════════════════════════════
        // ACTION: immediate_final (FAIL or REW — skip validation)
        // ═══════════════════════════════════════════
        if (action === 'immediate_final') {
            // Update qc_entry_temp
            await client.query(
                `UPDATE qc_entry_temp SET temp_grade = $2, final_grade = $2, remark = COALESCE($3, remark), reason = COALESCE($4, reason) WHERE bobbin_no = $1`,
                [bobbin_no, grade, remark || null, reason || null]
            );

            // Copy full record from qc_entry_temp into qc_entry
            const tempRow = (await client.query(`SELECT * FROM qc_entry_temp WHERE bobbin_no = $1`, [bobbin_no])).rows[0];

            if (!tempRow) {
                throw new Error("QC temp data not found.");
            }

            const excludeFields = ['created_at', 'updated_at', 'logged_in_user'];
            const columns = Object.keys(tempRow).filter(k => !excludeFields.includes(k));
            const values = columns.map(k => tempRow[k] === '' ? null : tempRow[k]);
            const placeholders = values.map((_, i) => `$${i + 1}`).join(',');
            const updateSet = columns.filter(k => k !== 'bobbin_no').map(k => `${k} = EXCLUDED.${k}`).join(',');

            await client.query(
                `INSERT INTO qc_entry (${columns.join(',')}) VALUES (${placeholders})
                 ON CONFLICT (bobbin_no) DO UPDATE SET ${updateSet}`,
                values
            );

            // Update bobbin_entries
            await client.query(
                `UPDATE bobbin_entries SET temp_grade = $2, final_grade = $2 WHERE bobbin_no = $1`,
                [bobbin_no, grade]
            );

            await client.query("COMMIT");

            return { success: true, type: "final", message: `Bobbin marked as ${grade}.`, grade };
        }

        // ═══════════════════════════════════════════
        // ACTION: final_grade (promote temp_grade to final)
        // ═══════════════════════════════════════════
        if (action === 'final_grade') {
            // Bobbins marked for H2 are not eligible for final grade
            const h2Check = await client.query(
                `SELECT for_h2 FROM bobbin_entries WHERE bobbin_no = $1`,
                [bobbin_no]
            );

            if (h2Check.rows[0]?.for_h2 === true) {
                await client.query("ROLLBACK");
                return { success: false, message: "Bobbin is marked for H2, not eligible for final grade" };
            }

            // Get temp_grade from qc_entry_temp
            const tempResult = await client.query(
                `SELECT temp_grade FROM qc_entry_temp WHERE bobbin_no = $1`,
                [bobbin_no]
            );

            if (tempResult.rows.length === 0) {
                throw new Error("QC temp data not found.");
            }

            const finalGrade = grade || tempResult.rows[0].temp_grade;

            // Update qc_entry_temp with final_grade
            await client.query(
                `UPDATE qc_entry_temp SET final_grade = $2 WHERE bobbin_no = $1`,
                [bobbin_no, finalGrade]
            );

            // Copy full record from qc_entry_temp into qc_entry
            const tempRow = (await client.query(`SELECT * FROM qc_entry_temp WHERE bobbin_no = $1`, [bobbin_no])).rows[0];

            const excludeFields = ['created_at', 'updated_at', 'logged_in_user'];
            const columns = Object.keys(tempRow).filter(k => !excludeFields.includes(k));
            const values = columns.map(k => tempRow[k] === '' ? null : tempRow[k]);
            const placeholders = values.map((_, i) => `$${i + 1}`).join(',');
            const updateSet = columns.filter(k => k !== 'bobbin_no').map(k => `${k} = EXCLUDED.${k}`).join(',');

            await client.query(
                `INSERT INTO qc_entry (${columns.join(',')}) VALUES (${placeholders})
                 ON CONFLICT (bobbin_no) DO UPDATE SET ${updateSet}`,
                values
            );

            // Update bobbin_entries (keep temp_grade and final_grade in sync, stamp final_grade_date)
            await client.query(
                `UPDATE bobbin_entries SET temp_grade = $2, final_grade = $2, final_grade_date = NOW() WHERE bobbin_no = $1`,
                [bobbin_no, finalGrade]
            );

            // If final grade is DCA1, upgrade product_type to G657A1250 across all tables
            if (finalGrade === 'DCA1') {
                const upgradedProductType = 'SMFG657A1250';

                // Capture the current product_type BEFORE the upgrade so we can
                // record the movement (existing -> new) in material_move.
                // Also grab fiber_length to store as the moved quantity (qty).
                const existingRes = await client.query(
                    `SELECT material_code, product_type, fiber_length FROM bobbin_entries WHERE bobbin_no = $1`,
                    [bobbin_no]
                );
                const existingProductType = existingRes.rows[0]?.product_type ?? null;
                const combinedProductType = existingProductType 
  ? `SMF${existingProductType}` 
  : 'SMF';
                const qty = existingRes.rows[0]?.fiber_length ?? null;
                // OLD/issuing code = the bobbin's stored material_code; fall back to
                // "SMF" + product_type (combinedProductType) for legacy NULLs.
                const oldMaterialCode = existingRes.rows[0]?.material_code || combinedProductType;

                await client.query(
                    `UPDATE qc_entry_temp SET product_type = $2 WHERE bobbin_no = $1`,
                    [bobbin_no, upgradedProductType]
                );

                await client.query(
                    `UPDATE qc_entry SET product_type = $2 WHERE bobbin_no = $1`,
                    [bobbin_no, upgradedProductType]
                );

                await client.query(
                    `UPDATE bobbin_entries SET product_type = $2, material_code = $2 WHERE bobbin_no = $1`,
                    [bobbin_no, upgradedProductType]
                );

                // Queue the product-type movement as an MTM (309) transfer in the
                // unified transactions table for the SAP posting scheduler:
                //   comp_material_code    <- existing product_type (issuing)
                //   issg_or_rcvg_material <- new product_type       (receiving)
                //   comp_batch            <- bobbin_no              (Batch)
                //   comp_quantity         <- fiber_length           (qty)
                //   ud_type               <- 'UD6' tag so it's clear which follow-up
                //                            lane this MTM row will queue on success
                await client.query(
                    `INSERT INTO transactions (
                        type, comp_material_code, issg_or_rcvg_material,
                        comp_batch, comp_quantity, ud_required, ud_type, status, created_at
                    ) VALUES ('MTM', $1, $2, $3, $4, false, 'UD6', false, current_timestamp)`,
                    [oldMaterialCode, upgradedProductType, bobbin_no, qty]
                );
            }

            await client.query("COMMIT");

            return { success: true, type: "final", message: `Final QC submitted! Grade: ${finalGrade}`, grade: finalGrade };
        }

        throw new Error("Invalid action. Must be 'temp_grade', 'immediate_final', or 'final_grade'.");

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

// Update missing QC values in qc_entry_temp
const ALLOWED_QC_COLUMNS = [
    'avg_lsa_atn_1310', 'avg_lsa_atn_1550', 'avg_lsa_atn_1625', 'avg_lsa_atn_1383',
    'max_lsa_atn_1310', 'max_lsa_atn_1550', 'max_lsa_atn_1625', 'max_lsa_atn_1383',
    'min_lsa_atn_1310', 'min_lsa_atn_1550', 'min_lsa_atn_1625', 'min_lsa_atn_1383',
    'atn_1310_top', 'atn_1550_top', 'atn_1625_top', 'atn_1383_top',
    'atn_1310_bottom', 'atn_1550_bottom', 'atn_1625_bottom', 'atn_1383_bottom',
    'max_atn_1310_top', 'max_atn_1550_top', 'max_atn_1625_top', 'max_atn_1383_top',
    'max_atn_1310_bottom', 'max_atn_1550_bottom', 'max_atn_1625_bottom', 'max_atn_1383_bottom',
    'max_tb_1310', 'max_tb_1550', 'max_tb_1625', 'max_tb_1383',
    'atn_1310_tb', 'atn_1550_tb', 'atn_1625_tb', 'atn_1383_tb',
    'atn_uniformity_1310', 'atn_uniformity_1550', 'atn_uniformity_1625', 'atn_uniformity_1383',
    'mfd_uniformity_1310', 'mfd_uniformity_1550', 'mfd_uniformity_1625', 'mfd_uniformity_1383',
    'step_1310_size', 'step_1550_size', 'step_1625_size', 'step_1383_size',
    'spike_1310_size', 'spike_1550_size', 'spike_1625_size', 'spike_1383_size',
    'spec_1310', 'spec_1550', 'spec_1285_1330',
    'mfd_1310_top', 'mfd_1310_bottom', 'mfd_1550_top', 'mfd_1550_bottom',
    'effective_area_1310', 'effective_area_1550',
    'cut_off_top', 'cut_off_bottom', 'cable_cut_off', 'mac_value',
    'clad_dia_top', 'clad_dia_bottom', 'core_clad_concentricity_top', 'core_clad_concentricity_bottom',
    'clad_ovality_top', 'clad_ovality_bottom', 'core_dia_top', 'core_dia_bottom',
    'core_ovality_top', 'core_ovality_bottom', 'primary_coating_dia_top', 'primary_coating_dia_bottom',
    'secondary_coating_dia_top', 'secondary_coating_dia_bottom',
    'primary_coating_concentricity_top', 'primary_coating_concentricity_bottom',
    'secondary_coating_concentricity_top', 'secondary_coating_concentricity_bottom',
    'coating_ovality_top', 'coating_ovality_bottom',
    'fiber_curl_top', 'fiber_curl_bottom', 'curl_defection_top', 'curl_defection_bottom',
    'zero_disp_wave', 'slope_zero_disp', 'disp_1550', 'disp_1285_1330', 'disp_1270_1340', 'disp_1575', 'disp_1460', 'disp_1490', 'slope_1490',
    'cd_1460', 'disp_1625', 'disp_1570', 'disp_1260', 'disp_slope', 'pmd_1310', 'pmd_1550',
    'm_100t_50mm_1550', 'm_100t_50mm_1310', 'm_100t_50mm_1625',
    'm_100t_60mm_1550', 'm_100t_60mm_1310', 'm_100t_60mm_1625',
    'm_1t_32mm_1550', 'm_1t_32mm_1310', 'm_1t_32mm_1625',
    'm_10t_30mm_1550', 'm_10t_30mm_1310', 'm_10t_30mm_1625',
    'm_1t_20mm_1550', 'm_1t_20mm_1310', 'm_1t_20mm_1625',
    'm_1t_15mm_1550', 'm_1t_15mm_1310', 'm_1t_15mm_1625',
    'm_1t_10mm_1550', 'm_1t_10mm_1310', 'm_1t_10mm_1625'
];

export const updateMissingValuesS = async (bobbin_no, values) => {
    // Case-insensitive matching: convert keys to lowercase for comparison
    const allowedLower = ALLOWED_QC_COLUMNS.map(c => c.toLowerCase());

    const validFields = Object.entries(values).filter(([key]) => allowedLower.includes(key.toLowerCase()));

    if (validFields.length === 0) {
        throw new Error("No valid fields provided.");
    }

    const setClauses = validFields.map(([key], i) => `"${key}" = $${i + 1}`);
    const params = validFields.map(([_, val]) => val);
    params.push(bobbin_no);

    const query = `UPDATE qc_entry_temp SET ${setClauses.join(', ')} WHERE bobbin_no = $${params.length}`;
    await pool.query(query, params);

    return { success: true, message: "Missing QC values updated successfully." };
};


// PT Check: Get full_check, is_sample, full_mbend from pt_entry by bobbin_no

export const ptCheckByBobbinS = async (bobbin_no) => {
    // 1. Check PT Entry
    const ptResult = await pool.query(
        `
        SELECT
            p.full_check,
            p.is_sample,
            p.full_mbend,
            p.a_cut_flaw,
            b.product_type,
            b.fid AS bobbin_fid,
            b.optical_length,
            b.fiber_length
        FROM pt_entry p
        LEFT JOIN bobbin_entries b
            ON p.bobbin_no = b.bobbin_no
        WHERE p.bobbin_no = $1
        LIMIT 1
        `,
        [bobbin_no]
    );

    if (ptResult.rows.length > 0) {
        const row = ptResult.rows[0];

        return {
            success: true,
            found: true,
            full_check: row.full_check === true,
            is_sample: row.is_sample === true,
            full_mbend: row.full_mbend === true,
            product_type: row.product_type,
            bobbin_fid: row.bobbin_fid,
            flaw_rewind_instr: row.a_cut_flaw,
            optical_length: row.optical_length,
            fiber_length: row.fiber_length
        };
    }

    // 2. Check Rewinding Entry
    const rewindingResult = await pool.query(
        `
        SELECT
            b.product_type,
            b.fid AS bobbin_fid,
            b.optical_length,
            b.fiber_length
        FROM rewinding_entry r
        LEFT JOIN bobbin_entries b
            ON r.bobbin_no = b.bobbin_no
        WHERE r.bobbin_no = $1
        LIMIT 1
        `,
        [bobbin_no]
    );

    if (rewindingResult.rows.length > 0) {
        const row = rewindingResult.rows[0];

        return {
            success: true,
            found: true,
            full_check: false,
            is_sample: false,
            full_mbend: false,
            product_type: row.product_type,
            bobbin_fid: row.bobbin_fid,
            flaw_rewind_instr: null,
            optical_length: row.optical_length,
            fiber_length: row.fiber_length
        };
    }

    // 3. Check Coloring Entry
    const coloringResult = await pool.query(
        `
        SELECT
            b.product_type,
            b.fid AS bobbin_fid,
            b.optical_length,
            b.fiber_length
        FROM coloring_entry c
        LEFT JOIN bobbin_entries b
            ON c.bobbin_no = b.bobbin_no
        WHERE c.bobbin_no = $1
        LIMIT 1
        `,
        [bobbin_no]
    );

    if (coloringResult.rows.length > 0) {
        const row = coloringResult.rows[0];

        return {
            success: true,
            found: true,
            full_check: true,
            is_sample: true,
            full_mbend: true,
            product_type: row.product_type,
            bobbin_fid: row.bobbin_fid,
            flaw_rewind_instr: null,
            optical_length: row.optical_length,
            fiber_length: row.fiber_length
        };
    }

    // 4. Not found anywhere
    return {
        success: false,
        found: false,
        message: "Bobbin not found."
    };
};

// export const ptCheckByBobbinS = async (bobbin_no) => {
//     const result = await pool.query(
//         `SELECT 
//         p.full_check, 
//         p.is_sample, 
//         p.full_mbend,
//         p.a_cut_flaw,
//         b.product_type,
//         b.fid AS bobbin_fid
//          FROM pt_entry p
//          LEFT JOIN bobbin_entries b
//          ON p.bobbin_no = b.bobbin_no
//           WHERE p.bobbin_no = $1
//            LIMIT 1`,
//         [bobbin_no]
//     );

    

//     if (result.rows.length === 0) {
//         return { success: false, found: false, message: "Bobbin not found in PT Entry" };
//     }

//     const row = result.rows[0];
//     return {
//         success: true,
//         found: true,
//         full_check: row.full_check === true,
//         is_sample: row.is_sample === true,
//         full_mbend: row.full_mbend === true,
//         product_type: row.product_type,
//         bobbin_fid: row.bobbin_fid,
//         flaw_rewind_instr: row.a_cut_flaw 
//     };
// };

// API: Flaw Rewind — log a missed draw flaw rewind instruction and mark bobbin as REW
// Mirrors submitRewindS (fg_rewind.service) for the draw/QC stage:
//   - Fetches bobbin_fid (fid) and product_type from bobbin_entries server-side
//   - Formats the remark in the same "Cut from X km to Y(reason:)" pattern
//   - Upserts qc_entry + qc_entry_temp with bobbin_fid, product_type, grades, remark
//   - Updates bobbin_entries grades + dispatch_status
//   - Inserts into fg_rewind if not already present
//   - Inserts into rewind_instr (table used by the rewinding module)
export const flawRewindS = async (payload) => {
    const { bobbin_no, p1, p2, instruction, reason, logged_in_user } = payload;

    // Build remark in the same format scanForRewindingS expects to parse
    const formattedRemark = (p1 && p2)
        ? `Cut from ${p1} km to ${p2}(${instruction || ''}:)`
        : instruction;

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        // 0. Fetch bobbin_fid (fid), product_type, fiber_length from bobbin_entries
        const bobbinRow = await client.query(
            `SELECT fid, product_type, fiber_length FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );
        if (bobbinRow.rows.length === 0) {
            throw new Error(`Bobbin ${bobbin_no} not found in bobbin_entries.`);
        }
        const { fid: bobbin_fid, product_type, fiber_length } = bobbinRow.rows[0];
        const totalLength = fiber_length ?? 0;

        // 1. Upsert qc_entry — insert with key fields if missing, update if exists
        await client.query(
            `INSERT INTO qc_entry (bobbin_no, bobbin_fid, product_type, temp_grade, final_grade, remark, reason)
             VALUES ($1, $2, $3, 'REW', 'REW', $4, $5)
             ON CONFLICT (bobbin_no) DO UPDATE
               SET bobbin_fid   = EXCLUDED.bobbin_fid,
                   product_type = EXCLUDED.product_type,
                   remark       = $4,
                   reason       = $5,
                   temp_grade   = 'REW',
                   final_grade  = 'REW'`,
            [bobbin_no, bobbin_fid, product_type, formattedRemark, reason || null]
        );

        // 2. Upsert qc_entry_temp — same
        await client.query(
            `INSERT INTO qc_entry_temp (bobbin_no, bobbin_fid, product_type, temp_grade, final_grade, remark, reason)
             VALUES ($1, $2, $3, 'REW', 'REW', $4, $5)
             ON CONFLICT (bobbin_no) DO UPDATE
               SET bobbin_fid   = EXCLUDED.bobbin_fid,
                   product_type = EXCLUDED.product_type,
                   remark       = $4,
                   reason       = $5,
                   temp_grade   = 'REW',
                   final_grade  = 'REW'`,
            [bobbin_no, bobbin_fid, product_type, formattedRemark, reason || null]
        );

        // 3. Update bobbin_entries grades + dispatch_status
        await client.query(
            `UPDATE bobbin_entries
             SET temp_grade = 'REW', final_grade = 'REW', dispatch_status = 'REW'
             WHERE bobbin_no = $1`,
            [bobbin_no]
        );

        // 4. Insert into fg_rewind (only if not already present)
        const rewType = (p1 && p2) ? 'CUT' : 'REWINDING';
        // Same lock key as the rewinding scan (rewinding.service.js lockFgRewindKey):
        // no two requests can create two fg_rewind rows for this bobbin.
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('fg_rewind:' || $1))`, [bobbin_no]);
        const fgExists = await client.query(
            `SELECT 1 FROM fg_rewind WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );
        if (fgExists.rows.length === 0) {
            await client.query(
                `INSERT INTO fg_rewind
                   (bobbin_no, bobbin_fid, total_length, balance_length, rewinding_type, last_child_fid, count)
                 VALUES
                   ($1, $2, $3, $3, $4, NULL, 0)`,
                [bobbin_no, bobbin_fid, totalLength, rewType]
            );
        }

        // 5. Insert into rewind_instr (same table the rewinding module reads)
        await client.query(
            `INSERT INTO rewind_instr
               (bobbin_no, bobbin_fid, p1, p2, instruction, is_done, logged_in_user, created_at)
             VALUES
               ($1, $2, $3, $4, $5, false, $6, NOW())`,
            [bobbin_no, bobbin_fid, p1 ?? null, p2 ?? null, instruction, logged_in_user]
        );

        await client.query("COMMIT");

        return { success: true, message: "Flaw rewind instruction saved and bobbin marked as REW." };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

// ═══════════════════════════════════════════════════════════════════════════
// BULK QC TEMP-GRADE FLOW (append-only — does not modify existing code)
// ═══════════════════════════════════════════════════════════════════════════

// validateBobbinQC opens its OWN pg client per call. It only VALIDATES and does
// NOT persist the grade — persistence is done by reusing submitQcEntryS's
// action:'temp_grade' path. Imported here (ES import declarations are hoisted,
// so appending at module end is valid and keeps this change append-only).
import { validateBobbinQC } from "./qc_grade.service.js";

/**
 * Bulk temp-grade flow.
 *
 * For EACH bobbin_no, in its own try/catch so one failure NEVER aborts the batch:
 *   1. Not in qc_entry_temp            -> SKIPPED_NO_TEST
 *   2. qc_entry.final_grade present     -> SKIPPED_HAS_GRADE
 *   3. Else validateBobbinQC(bobbin_no) and map the result. On PASSED, persist
 *      temp_grade by REUSING submitQcEntryS's action:'temp_grade' path (no SQL
 *      duplication).
 *
 * validateBobbinQC and submitQcEntryS each own their own pg client / transaction,
 * so they are called SEQUENTIALLY in the loop — never wrapped in an outer
 * transaction owned here (keeps within the pool size).
 *
 * @param {string[]} bobbin_nos
 * @returns {Promise<{ summary: object, results: object[] }>}
 */
export const gradeBulkTempS = async (bobbin_nos) => {
    const results = [];

    for (const rawBobbinNo of bobbin_nos) {
        // Normalize server-side so a stray space / lowercase doesn't cause a
        // false SKIPPED_NO_TEST. Bobbin numbers are stored trimmed + uppercase.
        const bobbin_no = String(rawBobbinNo).trim().toUpperCase();

        try {
            // Step 1: Run the FULL single-bobbin fetch prep before validating, so bulk
            // grading is self-sufficient and behaves EXACTLY like the single-bobbin flow.
            // fetchBobbinQcS performs (per bobbin, sequentially — each helper owns its
            // own pg client): temp->final auto-insert, grade sync into bobbin_entries,
            // optical_length sync, MBend copy + MAC calc, and MFD/cable-cutoff calc.
            // These populate mac_value + MBend columns in qc_entry_temp that
            // validateBobbinQC then reads (e.g. D->A1 conversion, MBend tiers).
            const fetchResult = await fetchBobbinQcS(bobbin_no);

            // Map fetch outcome onto the existing skip statuses (no behavior change):
            //  - not in bobbin_entries          -> SKIPPED_NO_TEST (bobbin not available)
            //  - already finalized (source final)-> SKIPPED_HAS_GRADE
            //  - in bobbin_entries but no usable QC row -> SKIPPED_NO_TEST
            if (fetchResult.success === false) {
                results.push({
                    bobbin_no,
                    status: "SKIPPED_NO_TEST",
                    message: fetchResult.in_bobbin_entries === false
                        ? "Bobbin not available"
                        : "Testing not done for this bobbin",
                });
                continue;
            }

            if (fetchResult.source === "final") {
                results.push({
                    bobbin_no,
                    status: "SKIPPED_HAS_GRADE",
                    message: "This bobbin already has a grade",
                });
                continue;
            }

            // Step 2: validate (own client — called sequentially). qc_entry_temp is now
            // fully prepped (mac_value + MBend copied) by fetchBobbinQcS above.
            const validation = await validateBobbinQC(bobbin_no);

            switch (validation.status) {
                case "PASSED": {
                    // Reuse the existing action:'temp_grade' submit path — no SQL
                    // duplication. For a bobbin already in qc_entry_temp this branch
                    // throws on failure and returns { success:true, ... } on success,
                    // but we still defensively check the return.
                    const saveResult = await submitQcEntryS({
                        bobbin_no,
                        grade: validation.matched_grade,
                        action: "temp_grade",
                    });

                    if (saveResult && saveResult.success === false) {
                        results.push({
                            bobbin_no,
                            status: "ERROR",
                            message: saveResult.message || "Failed to save temp grade",
                        });
                    } else {
                        results.push({
                            bobbin_no,
                            status: "PASSED",
                            matched_grade: validation.matched_grade,
                        });
                    }
                    break;
                }
                case "FAILED": {
                    results.push({
                        bobbin_no,
                        status: "FAILED",
                        failed_parameter: validation.failure_details?.failed_parameter,
                        failure_details: validation.failure_details,
                    });
                    break;
                }
                case "MISSING_DATA": {
                    results.push({
                        bobbin_no,
                        status: "MISSING_DATA",
                        missing_parameters: validation.missing_parameters,
                    });
                    break;
                }
                case "MBEND_REQUIRED": {
                    results.push({
                        bobbin_no,
                        status: "MBEND_REQUIRED",
                        message: validation.message,
                    });
                    break;
                }
                // Top/bottom gate (qc_grade.service.js): not graded, operator action needed.
                // REW is only reported here — it is NOT saved automatically.
                case "TEST_OTHER_SIDE":
                case "REW": {
                    results.push({
                        bobbin_no,
                        status: validation.status,
                        message: validation.message,
                        pairs: validation.pairs,
                    });
                    break;
                }
                // Optical length outside the fiber_length window: operator chooses REW or FAIL.
                // Nothing is saved automatically.
                case "LENGTH_REW": {
                    results.push({
                        bobbin_no,
                        status: "LENGTH_REW",
                        message: validation.message,
                        length_check: validation.length_check,
                    });
                    break;
                }
                case "ERROR":
                case "CRITICAL_ERROR":
                default: {
                    results.push({
                        bobbin_no,
                        status: "ERROR",
                        message: validation.message || "Unknown validation error",
                    });
                    break;
                }
            }
        } catch (error) {
            // One failure must NEVER abort the batch.
            results.push({
                bobbin_no,
                status: "ERROR",
                message: error.message,
            });
        }
    }

    const summary = {
        total: results.length,
        passed: results.filter((r) => r.status === "PASSED").length,
        failed: results.filter((r) => r.status === "FAILED").length,
        missing: results.filter((r) => r.status === "MISSING_DATA").length,
        mbend_required: results.filter((r) => r.status === "MBEND_REQUIRED").length,
        test_other_side: results.filter((r) => r.status === "TEST_OTHER_SIDE").length,
        rew: results.filter((r) => r.status === "REW").length,
        length_rew: results.filter((r) => r.status === "LENGTH_REW").length,
        skipped: results.filter(
            (r) => r.status === "SKIPPED_NO_TEST" || r.status === "SKIPPED_HAS_GRADE"
        ).length,
        error: results.filter((r) => r.status === "ERROR").length,
    };

    return { summary, results };
};

/**
 * List every bobbin present in bobbin_entries AND qc_entry_temp that has NO
 * temp_grade yet (qc_entry_temp.temp_grade IS NULL or ''), excluding any bobbin
 * that already has a final_grade in qc_entry.
 *
 * Note: qc_entry_temp has no matcode column in this DB, so only product_type is
 * returned alongside bobbin_no (matcode was optional in the spec).
 *
 * @returns {Promise<{ success: true, data: Array<{ bobbin_no: string, product_type: string|null }> }>}
 */
export const getPendingTempGradeS = async () => {
    const result = await pool.query(
        `SELECT be.bobbin_no,
                qt.product_type
           FROM bobbin_entries be
           JOIN qc_entry_temp qt ON qt.bobbin_no = be.bobbin_no
           LEFT JOIN qc_entry qe ON qe.bobbin_no = be.bobbin_no
          WHERE (qt.temp_grade IS NULL OR TRIM(qt.temp_grade::text) = '')
            AND (qe.final_grade IS NULL OR TRIM(qe.final_grade::text) = '')
          ORDER BY be.bobbin_no`
    );

    return { success: true, data: result.rows };
};

/**
 * List candidate bobbins for the QC Entry "Bulk Submit → Automatic" mode.
 *
 * A bobbin qualifies ONLY when ALL hold:
 *   1. It exists in qc_entry_temp.
 *   2. Its temp_grade is set (NOT NULL and not an empty string).
 *   3. Its final_grade is empty (NULL or empty string) in qc_entry_temp.
 *   4. It does NOT exist in qc_entry (not already finalized/moved).
 *   5. bobbin_entries.is_pv is true for this bobbin_no.
 *
 * Note: qc_entry_temp has no matcode column in this DB, so only product_type is
 * returned alongside bobbin_no / temp_grade (matcode was optional in the spec).
 * Results are deduped by bobbin_no.
 *
 * @returns {Promise<{ success: true, data: Array<{ bobbin_no: string, temp_grade: string, product_type: string|null }> }>}
 */
export const getPendingFinalSubmitS = async () => {
    const result = await pool.query(
        `SELECT DISTINCT ON (t.bobbin_no)
                t.bobbin_no,
                t.temp_grade,
                t.product_type
           FROM qc_entry_temp t
          WHERE t.temp_grade IS NOT NULL
            AND TRIM(t.temp_grade::text) <> ''
            AND (t.final_grade IS NULL OR TRIM(t.final_grade::text) = '')
            AND NOT EXISTS (
                SELECT 1 FROM qc_entry q WHERE q.bobbin_no = t.bobbin_no
            )
            AND EXISTS (
                SELECT 1 FROM bobbin_entries b
                 WHERE b.bobbin_no = t.bobbin_no
                   AND b.is_pv = true
            )
          ORDER BY t.bobbin_no`
    );

    return { success: true, data: result.rows };
};


// ═══════════════════════════════════════════════════════════════════════════
// FINAL QC SUBMIT (Submit button) — append-only, does not modify existing code
//
// Flow requested:
//   1. temp_grade missing in qc_entry_temp -> error "Grade not there"
//   2. temp_grade present but final_grade already set -> error
//      "QC process already complete"
//   3. Otherwise -> copy the full qc_entry_temp row as-is into qc_entry,
//      and sync temp_grade into bobbin_entries against bobbin_no.
// ═══════════════════════════════════════════════════════════════════════════
export const submitFinalQcS = async (bobbin_no) => {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const tempRes = await client.query(
            `SELECT * FROM qc_entry_temp WHERE bobbin_no = $1`,
            [bobbin_no]
        );

        if (tempRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return { success: false, message: "Bobbin not found in qc_entry_temp." };
        }

        // PV check: only bobbins with is_pv = true in bobbin_entries may be submitted
        const pvRes = await client.query(
            `SELECT 1 FROM bobbin_entries WHERE bobbin_no = $1 AND is_pv = true LIMIT 1`,
            [bobbin_no]
        );
        if (pvRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return { success: false, message: "Bobbin is not PV (is_pv is not true)." };
        }

        const tempRow = tempRes.rows[0];
        const tempGrade = tempRow.temp_grade;
        const finalGrade = tempRow.final_grade;

        const hasTempGrade = tempGrade !== null && tempGrade !== undefined && String(tempGrade).trim() !== '';
        const hasFinalGrade = finalGrade !== null && finalGrade !== undefined && String(finalGrade).trim() !== '';

        // 1. No temp_grade yet
        if (!hasTempGrade) {
            await client.query("ROLLBACK");
            return { success: false, message: "Grade not there." };
        }

        // 2. Already finalized
        if (hasFinalGrade) {
            await client.query("ROLLBACK");
            return { success: false, message: "QC process already complete." };
        }

        // 3. Copy full qc_entry_temp row as-is into qc_entry
        const excludeFields = ['created_at', 'updated_at', 'logged_in_user'];
        const columns = Object.keys(tempRow).filter(k => !excludeFields.includes(k));
        const values = columns.map(k => tempRow[k] === '' ? null : tempRow[k]);
        const placeholders = values.map((_, i) => `$${i + 1}`).join(',');
        const updateSet = columns.filter(k => k !== 'bobbin_no').map(k => `${k} = EXCLUDED.${k}`).join(',');

        await client.query(
            `INSERT INTO qc_entry (${columns.join(',')}) VALUES (${placeholders})
             ON CONFLICT (bobbin_no) DO UPDATE SET ${updateSet}`,
            values
        );

        // Sync temp_grade into bobbin_entries against bobbin_no and stamp submit_date
        await client.query(
            `UPDATE bobbin_entries SET temp_grade = $2, submit_date = NOW() WHERE bobbin_no = $1`,
            [bobbin_no, tempGrade]
        );

        await client.query("COMMIT");

        return { success: true, message: "QC submitted successfully.", grade: tempGrade };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};


// ═══════════════════════════════════════════════════════════════════════════
// BULK FINAL QC SUBMIT (append-only — does not modify existing code)
//
// Runs submitFinalQcS for each bobbin_no, one at a time (submitFinalQcS owns
// its own client/transaction), and NEVER aborts the batch on a single failure.
// Returns a per-bobbin result so the frontend can show success/failure +
// reason per bobbin, plus a summary count.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Bulk final-submit flow.
 *
 * For EACH bobbin_no, in its own try/catch:
 *   - Reuses submitFinalQcS(bobbin_no) (same guard rules: missing temp_grade,
 *     already-finalized, else copy qc_entry_temp -> qc_entry + sync bobbin_entries).
 *
 * @param {string[]} bobbin_nos
 * @returns {Promise<{ summary: object, results: object[] }>}
 */
export const submitFinalQcBulkS = async (bobbin_nos) => {
    const results = [];

    for (const rawBobbinNo of bobbin_nos) {
        const bobbin_no = String(rawBobbinNo).trim().toUpperCase();

        try {
            const result = await submitFinalQcS(bobbin_no);

            if (result.success) {
                results.push({
                    bobbin_no,
                    status: "SUCCESS",
                    message: result.message,
                    grade: result.grade,
                });
            } else {
                results.push({
                    bobbin_no,
                    status: "FAILED",
                    message: result.message,
                });
            }
        } catch (error) {
            // One failure must NEVER abort the batch.
            results.push({
                bobbin_no,
                status: "ERROR",
                message: error.message,
            });
        }
    }

    const summary = {
        total: results.length,
        success: results.filter((r) => r.status === "SUCCESS").length,
        failed: results.filter((r) => r.status === "FAILED").length,
        error: results.filter((r) => r.status === "ERROR").length,
    };

    return { summary, results };
};
