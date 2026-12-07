import pool from "../../db/postgres.js";
import { mbendReassignS } from "./mbend_reassign.service.js";
import { getMbendSpecS, validateSampleAgainstSpec } from "./mbend_spec.service.js";

export const MBEND_COLUMNS = [
    'm_100t_50mm_1550', 'm_100t_50mm_1310', 'm_100t_50mm_1625',
    'm_100t_60mm_1550', 'm_100t_60mm_1310', 'm_100t_60mm_1625',
    'm_1t_32mm_1550', 'm_1t_32mm_1310', 'm_1t_32mm_1625',
    'm_10t_30mm_1550', 'm_10t_30mm_1310', 'm_10t_30mm_1625',
    'm_1t_20mm_1550', 'm_1t_20mm_1310', 'm_1t_20mm_1625',
    'm_1t_15mm_1550', 'm_1t_15mm_1310', 'm_1t_15mm_1625',
    'm_1t_10mm_1550', 'm_1t_10mm_1310', 'm_1t_10mm_1625',
];

// Flags are read from the app_config table on every call (config_value = 'true' turns on).
// A missing row counts as false (original behavior).
//
// bypass_sample_grade_check: when true, skip sample temp_grade validation (NULL / REW / FAIL)
//   and the REW/FAIL self-heal reassign.
// enable_mbend_spec_check: used together with the bypass above. When true, the sample's MBend
//   values are checked against the mandatory rows of the mbend_spec table. A failing sample is
//   replaced via mbendReassignS and the search repeats.
const CFG_BYPASS_SAMPLE_GRADE_CHECK = 'bypass_sample_grade_check';
const CFG_ENABLE_MBEND_SPEC_CHECK = 'enable_mbend_spec_check';

const getConfigFlag = async (config_key) => {
    const res = await pool.query(
        `SELECT config_value FROM app_config WHERE config_key = $1`,
        [config_key]
    );
    return res.rows.length > 0
        && String(res.rows[0].config_value).trim().toLowerCase() === 'true';
};

// export const mbendCopyS = async (bobbin_no) => {
//     let mbend_copied = false;
//     let mac_calculated = false;
//     let sample_fid = null;
//     let mac_value = null;

//     // === MAC Calculation - ALWAYS runs first, independent of MBEnd copy ===
//     try {
//         const qcCurrent = await pool.query(
//             `SELECT mfd_1310_top, mfd_1310_bottom, cut_off_top, cut_off_bottom, mac_value
//              FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
//             [bobbin_no]
//         );

//         if (qcCurrent.rows.length > 0) {
//             const qcData = qcCurrent.rows[0];
//             const mfd = parseFloat(qcData.mfd_1310_top) || parseFloat(qcData.mfd_1310_bottom) || null;
//             const cutoff = parseFloat(qcData.cut_off_top) || parseFloat(qcData.cut_off_bottom) || null;

//             if (mfd && cutoff) {
//                 mac_value = (mfd * 1000 / cutoff).toFixed(3);
//                 console.log({ mfd, cutoff, mac_value });
//                 await pool.query(
//                     `UPDATE qc_entry_temp SET mac_value = $1 WHERE bobbin_no = $2`,
//                     [mac_value, bobbin_no]
//                 );
//                 mac_calculated = true;
//                 console.log(`[MBEnd] MAC calculated: ${mac_value} for ${bobbin_no}`);
//             } else {
//                 console.log(`[MBEnd] MAC skipped: MFD or cut-off unavailable for ${bobbin_no}`);
//             }
//         }
//     } catch (macErr) {
//         console.error(`[MBEnd] MAC calculation error for ${bobbin_no}:`, macErr.message);
//     }

//     // === MBEnd Copy - wrapped in try-catch so it never affects MAC result ===
//     try {
//         // Step 1: Get the scanned bobbin's pt_entry record
//         const ptEntry = await pool.query(
//             `SELECT * FROM pt_entry WHERE bobbin_no = $1 LIMIT 1`,
//             [bobbin_no]
//         );

//         if (ptEntry.rows.length === 0) {
//             console.log(`[MBEnd] Bobbin not found in pt_entry: ${bobbin_no}`);
//             return { success: true, message: "Bobbin not found in pt_entry - MAC done", mbend_copied, mac_calculated, mac_value };
//         }

//         const currentBobbin = ptEntry.rows[0];
//         const spool_id = currentBobbin.spool_id;
//         const startLength = parseFloat(currentBobbin.start_length) || 0;

//         // If full_mbend = true, skip MBEnd copy
//         if (currentBobbin.full_mbend === true) {
//             console.log(`[MBEnd] Skipping MBEnd copy: ${bobbin_no} has full_mbend=true`);
//             return { success: true, message: "full_mbend bobbin - MBEnd copy skipped", mbend_copied, mac_calculated, mac_value };
//         }

//         // Step 2: Find the nearest PREVIOUS sample bobbin in the same spool
//         const sampleResult = await pool.query(
//             `SELECT bobbin_no, fid, start_length FROM pt_entry
//              WHERE spool_id = $1 AND is_sample = true AND start_length < $2
//              ORDER BY start_length DESC LIMIT 1`,
//             [spool_id, startLength]
//         );

//         if (sampleResult.rows.length === 0) {
//             console.log(`[MBEnd] No previous sample found for ${bobbin_no}`);
//             return { success: true, message: "No previous sample bobbin found", mbend_copied, mac_calculated, mac_value };
//         }

//         const sampleBobbin = sampleResult.rows[0];
//         sample_fid = sampleBobbin.fid;
//         console.log(`[MBEnd] Previous sample found: ${sampleBobbin.bobbin_no} (FID: ${sample_fid})`);

//         // Step 3: Validate the sample bobbin's qc_entry_temp record
//         const sampleQC = await pool.query(
//             `SELECT * FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
//             [sampleBobbin.bobbin_no]
//         );

//         if (sampleQC.rows.length === 0) {
//             return { success: true, message: "Sample has no QC temp record", mbend_copied, mac_calculated, mac_value };
//         }

//         const sampleData = sampleQC.rows[0];

//         // Check temp_grade is valid (not NULL, not 'REW', not 'FAIL')
//         if (!sampleData.temp_grade || sampleData.temp_grade === 'REW' || sampleData.temp_grade === 'FAIL') {
//             return { success: true, message: "Sample temp_grade is NULL/REW/FAIL", mbend_copied, mac_calculated, mac_value };
//         }

//         // Step 4: Copy MBEnd values from sample to current bobbin
//         const setClauses = MBEND_COLUMNS.map((col, i) => `${col} = $${i + 1}`).join(', ');
//         const mbValues = MBEND_COLUMNS.map(col => sampleData[col] ?? null);

//         await pool.query(
//             `UPDATE qc_entry_temp SET ${setClauses} WHERE bobbin_no = $${MBEND_COLUMNS.length + 1}`,
//             [...mbValues, bobbin_no]
//         );

//         mbend_copied = true;
//     } catch (mbendErr) {
//         console.error(`[MBEnd] MBEnd copy error for ${bobbin_no}:`, mbendErr.message);
//     }

//     return { success: true, message: "MBEnd copy + MAC calc done", mbend_copied, mac_calculated, sample_fid, mac_value };
// };





export const mbendCopyS = async (bobbin_no) => {
    let mbend_copied = false;
    let mac_calculated = false;
    let sample_fid = null;
    let mac_value = null;

    // === MAC Calculation - ALWAYS runs first, independent of MBEnd copy ===
    try {
        const qcCurrent = await pool.query(
            `SELECT mfd_1310_top, mfd_1310_bottom, cut_off_top, cut_off_bottom, mac_value
             FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );

        if (qcCurrent.rows.length > 0) {
            const qcData = qcCurrent.rows[0];
            const mfd = parseFloat(qcData.mfd_1310_top) || parseFloat(qcData.mfd_1310_bottom) || null;
            const cutoff = parseFloat(qcData.cut_off_top) || parseFloat(qcData.cut_off_bottom) || null;

            if (mfd && cutoff) {
                mac_value = (mfd * 1000 / cutoff).toFixed(3);
                console.log({ mfd, cutoff, mac_value });
                await pool.query(
                    `UPDATE qc_entry_temp SET mac_value = $1 WHERE bobbin_no = $2`,
                    [mac_value, bobbin_no]
                );
                mac_calculated = true;
                console.log(`[MBEnd] MAC calculated: ${mac_value} for ${bobbin_no}`);
            } else {
                console.log(`[MBEnd] MAC skipped: MFD or cut-off unavailable for ${bobbin_no}`);
            }
        }
    } catch (macErr) {
        console.error(`[MBEnd] MAC calculation error for ${bobbin_no}:`, macErr.message);
    }

    // === MBEnd Copy - wrapped in try-catch so it never affects MAC result ===
    try {
        // Step 1: Get the scanned bobbin's pt_entry record
        const ptEntry = await pool.query(
            `SELECT * FROM pt_entry WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );

        if (ptEntry.rows.length === 0) {
            console.log(`[MBEnd] Bobbin not found in pt_entry: ${bobbin_no}`);
            return { success: true, message: "Bobbin not found in pt_entry - MAC done", mbend_copied, mac_calculated, mac_value };
        }

        const currentBobbin = ptEntry.rows[0];
        const spool_id = currentBobbin.spool_id;
        const startLength = parseFloat(currentBobbin.start_length) || 0;

        // If full_mbend = true, skip MBEnd copy
        if (currentBobbin.full_mbend === true) {
            console.log(`[MBEnd] Skipping MBEnd copy: ${bobbin_no} has full_mbend=true`);
            return { success: true, message: "full_mbend bobbin - MBEnd copy skipped", mbend_copied, mac_calculated, mac_value };
        }

        // === NEW: Check the SCANNED bobbin actually has a qc_entry_temp row before doing anything else.
        // Without a row here, the final UPDATE would match 0 rows and silently do nothing
        // while still (incorrectly) reporting success - so bail out early instead. ===
        const currentQC = await pool.query(
            `SELECT bobbin_no FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );

        if (currentQC.rows.length === 0) {
            console.log(`[MBEnd] Scanned bobbin ${bobbin_no} has no qc_entry_temp row yet - skipping MBEnd copy.`);
            return {
                success: true,
                message: "Scanned bobbin has no qc_entry_temp row - MBEnd copy skipped",
                mbend_copied,
                mac_calculated,
                mac_value
            };
        }

        // Fetch current product type from bobbin_entries (live lookup, so it reflects
        // any conversion e.g. D -> A1 decided at temp_grade click time)
        const bobbinEntry = await pool.query(
            `SELECT product_type FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );
        const productType = bobbinEntry.rows[0]?.product_type || null;
        console.log(`[MBEnd] Product type for ${bobbin_no}: ${productType}`);

        // Step 2 + 3: Find the nearest PREVIOUS sample bobbin and validate its grade.
        // SELF-HEAL: if that sample's temp_grade is REW/FAIL, the sample is no longer
        // trustworthy. This can happen when a grade arrives via backend/machine
        // integration (no frontend scan ever triggers mbendReassignS). So here we
        // reassign the cycle (promote the next valid sample) and re-find, repeating
        // until we land on a sample with a valid grade — or run out of candidates.
        // Bounded by MAX_REASSIGN_ATTEMPTS so a spool where every candidate is
        // REW/FAIL can never loop forever.
        const MAX_REASSIGN_ATTEMPTS = 10;
        let sampleData = null;
        let sampleBobbin = null;
        let attempts = 0;

        // Feature flags from app_config (read once per call).
        const BYPASS_SAMPLE_GRADE_CHECK = await getConfigFlag(CFG_BYPASS_SAMPLE_GRADE_CHECK);
        const ENABLE_MBEND_SPEC_CHECK = await getConfigFlag(CFG_ENABLE_MBEND_SPEC_CHECK);
        console.log(`[MBEnd] Flags: bypass_sample_grade_check=${BYPASS_SAMPLE_GRADE_CHECK}, enable_mbend_spec_check=${ENABLE_MBEND_SPEC_CHECK}`);

        // Load the MBend spec once per call (only when the spec check is active).
        const specRows = BYPASS_SAMPLE_GRADE_CHECK && ENABLE_MBEND_SPEC_CHECK
            ? await getMbendSpecS()
            : [];

        while (true) {
            const sampleResult = await pool.query(
                `SELECT bobbin_no, fid, start_length FROM pt_entry
                 WHERE spool_id = $1 AND is_sample = true AND start_length < $2
                 ORDER BY start_length DESC LIMIT 1`,
                [spool_id, startLength]
            );

            if (sampleResult.rows.length === 0) {
                console.log(`[MBEnd] No previous sample found for ${bobbin_no}`);
                return { success: true, message: "No previous sample bobbin found", mbend_copied, mac_calculated, mac_value };
            }

            sampleBobbin = sampleResult.rows[0];
            sample_fid = sampleBobbin.fid;
            console.log(`[MBEnd] Previous sample found: ${sampleBobbin.bobbin_no} (FID: ${sample_fid})`);

            // Validate the sample bobbin's qc_entry_temp record
            const sampleQC = await pool.query(
                `SELECT * FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
                [sampleBobbin.bobbin_no]
            );

            if (sampleQC.rows.length === 0) {
                return { success: true, message: "Sample has no QC temp record", mbend_copied, mac_calculated, mac_value };
            }

            const candidate = sampleQC.rows[0];

            // TEMPORARY BYPASS: accept the sample regardless of temp_grade.
            // Only the MBend value check below decides whether to copy.
            if (BYPASS_SAMPLE_GRADE_CHECK) {
                // Spec check off, or sample has no MBend values at all (handled by the
                // alert logic below, no reassign): accept the sample as-is.
                const sampleHasAnyMbend = MBEND_COLUMNS.some(
                    col => candidate[col] !== null && candidate[col] !== undefined
                );
                if (!ENABLE_MBEND_SPEC_CHECK || !sampleHasAnyMbend) {
                    sampleData = candidate;
                    break;
                }

                // Spec check: only mandatory columns; a NULL in a mandatory column fails (see mbend_spec table).
                const specResult = validateSampleAgainstSpec(candidate, specRows);
                if (specResult.valid) {
                    sampleData = candidate;
                    break;
                }

                console.log(`[MBEnd] Sample ${sampleBobbin.bobbin_no} failed MBend spec:`, JSON.stringify(specResult.violations));

                // Mandatory value missing (NULL): return an error, do NOT reassign.
                // The operator must complete MBend for these parameters first.
                const missingColumns = specResult.violations
                    .filter(v => v.reason === 'missing (mandatory)')
                    .map(v => v.column);
                if (missingColumns.length > 0) {
                    const missingMsg = `Sample bobbin ${sampleBobbin.bobbin_no} has no value for mandatory parameter(s): ${missingColumns.join(', ')}. Please complete MBend for these parameters first.`;
                    console.warn(`[MBEnd] ${missingMsg}`);
                    return {
                        success: true,
                        message: missingMsg,
                        mbend_copied,
                        mac_calculated,
                        sample_fid,
                        mac_value,
                        mbend_missing_value: true,
                        missing_columns: missingColumns,
                        sample_bobbin_no: sampleBobbin.bobbin_no
                    };
                }

                // Only out-of-spec values (below min / above max / not numeric) reach here → reassign.
                const specFailReturn = {
                    success: true,
                    message: "Sample MBend values failed spec",
                    mbend_copied,
                    mac_calculated,
                    sample_fid,
                    mac_value,
                    mbend_spec_failed: true,
                    sample_bobbin_no: sampleBobbin.bobbin_no,
                    spec_violations: specResult.violations
                };

                if (attempts >= MAX_REASSIGN_ATTEMPTS) {
                    console.warn(`[MBEnd] Reached max reassign attempts (${MAX_REASSIGN_ATTEMPTS}) for ${bobbin_no}; sample ${sampleBobbin.bobbin_no} still fails spec. Stopping.`);
                    return specFailReturn;
                }

                attempts++;
                try {
                    // force: the sample's grade may be valid/NULL, so skip the FAIL/REW grade check.
                    const reassignRes = await mbendReassignS(sampleBobbin.bobbin_no, { force: true });
                    console.log(`[MBEnd] Spec reassign result for ${sampleBobbin.bobbin_no}:`, reassignRes?.message);
                    if (!reassignRes?.reassigned) {
                        return specFailReturn;
                    }
                } catch (reassignErr) {
                    console.error(`[MBEnd] Spec reassign error for ${sampleBobbin.bobbin_no}:`, reassignErr.message);
                    return specFailReturn;
                }
                continue; // search again for the newly promoted sample
            }

            const sampleGrade = candidate.temp_grade === null || candidate.temp_grade === undefined
                ? ''
                : String(candidate.temp_grade).trim().toUpperCase();

            // Valid, gradable sample → done searching.
            if (sampleGrade !== '' && sampleGrade !== 'REW' && sampleGrade !== 'FAIL') {
                sampleData = candidate;
                break;
            }

            // NULL grade (not yet graded) → nothing to reassign on; behave as before.
            if (sampleGrade === '') {
                return { success: true, message: "Sample temp_grade is NULL/REW/FAIL", mbend_copied, mac_calculated, mac_value };
            }

            // REW/FAIL sample → self-heal: reassign the cycle, then re-find.
            if (attempts >= MAX_REASSIGN_ATTEMPTS) {
                console.warn(`[MBEnd] Reached max reassign attempts (${MAX_REASSIGN_ATTEMPTS}) for ${bobbin_no}; sample ${sampleBobbin.bobbin_no} still ${sampleGrade}. Stopping.`);
                return { success: true, message: "Sample temp_grade is NULL/REW/FAIL", mbend_copied, mac_calculated, mac_value };
            }

            attempts++;
            console.log(`[MBEnd] Sample ${sampleBobbin.bobbin_no} is ${sampleGrade} - reassigning cycle (attempt ${attempts}/${MAX_REASSIGN_ATTEMPTS}).`);
            try {
                const reassignRes = await mbendReassignS(sampleBobbin.bobbin_no);
                console.log(`[MBEnd] Reassign result for ${sampleBobbin.bobbin_no}:`, reassignRes?.message);
                // If reassign made no change (e.g. no eligible next sample yet),
                // re-finding would return the same REW/FAIL sample → stop to avoid a spin.
                if (!reassignRes?.reassigned) {
                    console.log(`[MBEnd] No reassignment happened for ${sampleBobbin.bobbin_no} - stopping self-heal.`);
                    return { success: true, message: "Sample temp_grade is NULL/REW/FAIL", mbend_copied, mac_calculated, mac_value };
                }
            } catch (reassignErr) {
                console.error(`[MBEnd] Reassign error for ${sampleBobbin.bobbin_no}:`, reassignErr.message);
                return { success: true, message: "Sample temp_grade is NULL/REW/FAIL", mbend_copied, mac_calculated, mac_value };
            }
            // Loop again — the next iteration's find query now returns the newly promoted sample.
        }

        // === Check if sample bobbin has ANY MBend value filled ===
        console.log(`[MBEnd] Sample MBend values for ${sampleBobbin.bobbin_no}:`,
            MBEND_COLUMNS.reduce((acc, col) => ({ ...acc, [col]: sampleData[col] }), {}));

        const hasAnyMbendValue = MBEND_COLUMNS.some(
            col => sampleData[col] !== null && sampleData[col] !== undefined
        );

        if (!hasAnyMbendValue) {
            // === D-type product (e.g. G652D250): MBend not expected, skip silently, no alert ===
            if (productType === 'G652D250') {
                console.log(`[MBEnd] Sample has no MBend data, but product type is ${productType} - skipping silently, no alert.`);
                return {
                    success: true,
                    message: "D product - sample has no MBend data, skipped silently",
                    mbend_copied,
                    mac_calculated,
                    sample_fid,
                    mac_value
                };
            }

            // === All other product types (A1/A2 etc.): alert operator ===
            const alertMsg = `Bobbin ${sampleBobbin.bobbin_no} is the sample bobbin for this spool, but MBend has not been done for it yet. Please complete MBend for ${sampleBobbin.bobbin_no} first, then take its temp grade.`;
            console.warn(`[MBEnd] ${alertMsg}`);
            return {
                success: true,
                message: alertMsg,
                mbend_copied,
                mac_calculated,
                sample_fid,
                mac_value,
                mbend_alert: true,
                sample_bobbin_no: sampleBobbin.bobbin_no
            };
        }

        // Step 4: Copy MBEnd values from sample to current bobbin
        // (runs for any product type as long as the sample actually has data,
        // and we've already confirmed the current bobbin's qc_entry_temp row exists)
        const setClauses = MBEND_COLUMNS.map((col, i) => `${col} = $${i + 1}`).join(', ');
        const mbValues = MBEND_COLUMNS.map(col => sampleData[col] ?? null);

        const updateResult = await pool.query(
            `UPDATE qc_entry_temp SET ${setClauses} WHERE bobbin_no = $${MBEND_COLUMNS.length + 1}`,
            [...mbValues, bobbin_no]
        );

        if (updateResult.rowCount > 0) {
            mbend_copied = true;
        } else {
            console.warn(`[MBEnd] UPDATE matched 0 rows unexpectedly for ${bobbin_no}`);
        }
    } catch (mbendErr) {
        console.error(`[MBEnd] MBEnd copy error for ${bobbin_no}:`, mbendErr.message);
    }

    return { success: true, message: "MBEnd copy + MAC calc done", mbend_copied, mac_calculated, sample_fid, mac_value };
};