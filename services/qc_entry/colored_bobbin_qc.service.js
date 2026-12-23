import pool from "../../db/postgres.js";

/**
 * QC measurement parameters to copy from parent bobbin's QC record
 * to the colored bobbin's qc_entry_temp record.
 * 
 * IMPORTANT: Only explicitly configured parameters are copied.
 * Add or remove fields here as needed — this is the single source of truth.
 */
const COLORED_BOBBIN_COPY_FIELDS = [
    // Attenuation
   // 'avg_lsa_atn_1310', 'avg_lsa_atn_1550', 'avg_lsa_atn_1625', 'avg_lsa_atn_1383',
   // 'max_lsa_atn_1310', 'max_lsa_atn_1550', 'max_lsa_atn_1625', 'max_lsa_atn_1383',
   // 'min_lsa_atn_1310', 'min_lsa_atn_1550', 'min_lsa_atn_1625', 'min_lsa_atn_1383',
   // 'atn_1310_top', 'atn_1550_top', 'atn_1625_top', 'atn_1383_top',
   // 'atn_1310_bottom', 'atn_1550_bottom', 'atn_1625_bottom', 'atn_1383_bottom',
   // 'max_atn_1310_top', 'max_atn_1550_top', 'max_atn_1625_top', 'max_atn_1383_top',
   // 'max_atn_1310_bottom', 'max_atn_1550_bottom', 'max_atn_1625_bottom', 'max_atn_1383_bottom',
   // 'max_tb_1310', 'max_tb_1550', 'max_tb_1625', 'max_tb_1383',
   // 'atn_1310_tb', 'atn_1550_tb', 'atn_1625_tb', 'atn_1383_tb',
   // 'atn_uniformity_1310', 'atn_uniformity_1550', 'atn_uniformity_1625', 'atn_uniformity_1383',

    // MFD
    //'mfd_uniformity_1310', 'mfd_uniformity_1550', 'mfd_uniformity_1625', 'mfd_uniformity_1383',
    //'mfd_1310_top', 'mfd_1310_bottom', 'mfd_1550_top', 'mfd_1550_bottom',
    'mfd_1310_top',

    // Step/Spike
    //'step_1310_size', 'step_1550_size', 'step_1625_size', 'step_1383_size',
    //'spike_1310_size', 'spike_1550_size', 'spike_1625_size', 'spike_1383_size',

    // Spectral attenuation
    //'spec_1310', 'spec_1550', 'spec_1285_1330',

    // Effective area
    'effective_area_1310', 'effective_area_1550',

    // Cut-off & MAC
    'cut_off_top', 'cut_off_bottom', 'cable_cut_off', 'mac_value',

    // Geometry
    'clad_dia_top', 'clad_dia_bottom',
    'core_clad_concentricity_top', 'core_clad_concentricity_bottom',
    'clad_ovality_top', 'clad_ovality_bottom',
    'core_dia_top', 'core_dia_bottom',
    'core_ovality_top', 'core_ovality_bottom',
    'primary_coating_dia_top', 'primary_coating_dia_bottom',
    'secondary_coating_dia_bottom',
    'primary_coating_concentricity_top', 'primary_coating_concentricity_bottom',
    'secondary_coating_concentricity_top', 'secondary_coating_concentricity_bottom',
    'coating_ovality_top', 'coating_ovality_bottom',
    //'secondary_coating_dia_top',

    // Curl
    'fiber_curl_top', 'fiber_curl_bottom',
    'curl_defection_top', 'curl_defection_bottom',

    // Dispersion
    'zero_disp_wave', 'slope_zero_disp',
    'disp_1550', 'disp_1285_1330', 'disp_1270_1340', 'disp_1575',
    'disp_1460', 'disp_1490', 'slope_1490','slope_1550','slope_1290',
    'cd_1460', 'disp_1625', 'disp_1570', 'disp_1260', 'disp_slope',
    'disp_1270_1360',

    // PMD
    'pmd_1310', 'pmd_1550',

    // MBend
    'm_100t_50mm_1550', 'm_100t_50mm_1310', 'm_100t_50mm_1625',
    'm_100t_60mm_1550', 'm_100t_60mm_1310', 'm_100t_60mm_1625',
    'm_1t_32mm_1550', 'm_1t_32mm_1310', 'm_1t_32mm_1625',
    'm_10t_30mm_1550', 'm_10t_30mm_1310', 'm_10t_30mm_1625',
    'm_1t_20mm_1550', 'm_1t_20mm_1310', 'm_1t_20mm_1625',
    'm_1t_15mm_1550', 'm_1t_15mm_1310', 'm_1t_15mm_1625',
    'm_1t_10mm_1550', 'm_1t_10mm_1310', 'm_1t_10mm_1625',
];

/**
 * Handles the colored bobbin QC parameter copy logic.
 * 
 * Flow:
 * 1. Check if bobbin exists in coloring_entry
 * 2. If not found → return is_colored: false (skip)
 * 3. If found → get parent_bobbin_no
 * 4. Check if colored bobbin already exists in qc_entry_temp
 * 5. If already exists → return existing: true (do not copy again)
 * 6. If not exists → find parent QC record (qc_entry first, then qc_entry_temp)
 * 7. Copy configured parameters into qc_entry_temp for the colored bobbin
 */
// export const handleColoredBobbinQcS = async (bobbin_no) => {
//     const client = await pool.connect();

//     try {
//         await client.query("BEGIN");

//         // Step 1: Check if bobbin exists in coloring_entry
//         const coloringResult = await client.query(
//             `SELECT bobbin_no, parent_bobbin_no FROM coloring_entry WHERE bobbin_no = $1 LIMIT 1`,
//             [bobbin_no]
//         );

//         if (coloringResult.rows.length === 0) {
//             // Not a colored bobbin — skip entirely
//             await client.query("COMMIT");
//             return {
//                 success: true,
//                 is_colored: false,
//                 copied: false
//             };
//         }

//         const coloringRecord = coloringResult.rows[0];
//         const parent_bobbin_no = coloringRecord.parent_bobbin_no;

//         // Validate parent_bobbin_no exists
//         if (!parent_bobbin_no) {
//             await client.query("COMMIT");
//             return {
//                 success: true,
//                 is_colored: true,
//                 copied: false,
//                 message: "Colored bobbin found but parent_bobbin_no is missing."
//             };
//         }

//         // Step 2: Check if colored bobbin already has data in qc_entry_temp
//         const existingTemp = await client.query(
//             `SELECT bobbin_no FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
//             [bobbin_no]
//         );

//         if (existingTemp.rows.length > 0) {
//             // Already exists — do NOT copy parent QC data again
//             await client.query("COMMIT");
//             return {
//                 success: true,
//                 is_colored: true,
//                 copied: false,
//                 existing: true
//             };
//         }

//         // Step 3: Find parent QC record
//         // Priority: qc_entry (finalized) first, then qc_entry_temp
//         let parentQcData = null;

//         const parentQcFinal = await client.query(
//             `SELECT * FROM qc_entry WHERE bobbin_no = $1 LIMIT 1`,
//             [parent_bobbin_no]
//         );

//         if (parentQcFinal.rows.length > 0) {
//             parentQcData = parentQcFinal.rows[0];
//         } else {
//             // Fallback to qc_entry_temp
//             const parentQcTemp = await client.query(
//                 `SELECT * FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
//                 [parent_bobbin_no]
//             );

//             if (parentQcTemp.rows.length > 0) {
//                 parentQcData = parentQcTemp.rows[0];
//             }
//         }

//         if (!parentQcData) {
//             // Parent QC record not found — cannot copy
//             await client.query("COMMIT");
//             return {
//                 success: true,
//                 is_colored: true,
//                 copied: false,
//                 message: "Parent QC record not found for parent bobbin: " + parent_bobbin_no
//             };
//         }

//         // Step 4: Get colored bobbin's identifying info from bobbin_entries
//         const bobbinInfo = await client.query(
//             `SELECT fid, product_type FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
//             [bobbin_no]
//         );

//         const bobbin_fid = bobbinInfo.rows.length > 0 ? bobbinInfo.rows[0].fid : null;
//         const product_type = bobbinInfo.rows.length > 0 ? bobbinInfo.rows[0].product_type : null;

//         // Step 5: Build the INSERT for qc_entry_temp with only configured fields
//         // Start with identity columns for the colored bobbin
//         const insertColumns = ['bobbin_no', 'bobbin_fid', 'product_type'];
//         const insertValues = [bobbin_no, bobbin_fid, product_type];

//         // Add only configured QC measurement parameters from parent
//         for (const field of COLORED_BOBBIN_COPY_FIELDS) {
//             const value = parentQcData[field];
//             if (value !== undefined && value !== null && value !== '') {
//                 insertColumns.push(field);
//                 insertValues.push(value);
//             }
//         }

//         const placeholders = insertValues.map((_, i) => `$${i + 1}`).join(', ');

//         await client.query(
//             `INSERT INTO qc_entry_temp (${insertColumns.join(', ')}) VALUES (${placeholders})`,
//             insertValues
//         );

//         await client.query("COMMIT");

//         return {
//             success: true,
//             is_colored: true,
//             copied: true,
//             message: "Colored bobbin QC parameters copied successfully."
//         };

//     } catch (error) {
//         await client.query("ROLLBACK");
//         console.error('[ColoredBobbinQC] Error:', error.message);
//         throw error;
//     } finally {
//         client.release();
//     }
// };



// export const handleColoredBobbinQcS = async (bobbin_no) => {
//     const client = await pool.connect();

//     try {
//         await client.query("BEGIN");

//         // Step 0: If bobbin is already in pt_entry, colored logic should not run
//         const ptEntryCheck = await client.query(
//             `SELECT bobbin_no FROM pt_entry WHERE bobbin_no = $1 LIMIT 1`,
//             [bobbin_no]
//         );

//         if (ptEntryCheck.rows.length > 0) {
//             await client.query("COMMIT");
//             return {
//                 success: true,
//                 is_colored: false,
//                 copied: false,
//                 message: "Bobbin found in pt_entry — colored bobbin logic skipped."
//             };
//         }

//         // Step 1: Check if bobbin exists in coloring_entry
//         const coloringResult = await client.query(
//             `SELECT bobbin_no, parent_bobbin_no FROM coloring_entry WHERE bobbin_no = $1 LIMIT 1`,
//             [bobbin_no]
//         );

//         if (coloringResult.rows.length === 0) {
//             // Not a colored bobbin — skip entirely
//             await client.query("COMMIT");
//             return {
//                 success: true,
//                 is_colored: false,
//                 copied: false
//             };
//         }

//         const coloringRecord = coloringResult.rows[0];
//         const parent_bobbin_no = coloringRecord.parent_bobbin_no;

//         // Validate parent_bobbin_no exists
//         if (!parent_bobbin_no) {
//             await client.query("COMMIT");
//             return {
//                 success: true,
//                 is_colored: true,
//                 copied: false,
//                 message: "Colored bobbin found but parent_bobbin_no is missing."
//             };
//         }

//         // Step 2: Check if colored bobbin already has data in qc_entry_temp
//         const existingTemp = await client.query(
//             `SELECT bobbin_no FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
//             [bobbin_no]
//         );

//         if (existingTemp.rows.length > 0) {
//             // Already exists — do NOT copy parent QC data again
//             await client.query("COMMIT");
//             return {
//                 success: true,
//                 is_colored: true,
//                 copied: false,
//                 existing: true
//             };
//         }

//         // Step 3: Find parent QC record
//         // Priority: qc_entry (finalized) first, then qc_entry_temp
//         let parentQcData = null;

//         const parentQcFinal = await client.query(
//             `SELECT * FROM qc_entry WHERE bobbin_no = $1 LIMIT 1`,
//             [parent_bobbin_no]
//         );

//         if (parentQcFinal.rows.length > 0) {
//             parentQcData = parentQcFinal.rows[0];
//         } else {
//             // Fallback to qc_entry_temp
//             const parentQcTemp = await client.query(
//                 `SELECT * FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
//                 [parent_bobbin_no]
//             );

//             if (parentQcTemp.rows.length > 0) {
//                 parentQcData = parentQcTemp.rows[0];
//             }
//         }

//         if (!parentQcData) {
//             // Parent QC record not found — cannot copy
//             await client.query("COMMIT");
//             return {
//                 success: true,
//                 is_colored: true,
//                 copied: false,
//                 message: "Parent QC record not found for parent bobbin: " + parent_bobbin_no
//             };
//         }

//         // Step 4: Get colored bobbin's identifying info from bobbin_entries
//         const bobbinInfo = await client.query(
//             `SELECT fid, product_type FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
//             [bobbin_no]
//         );

//         const bobbin_fid = bobbinInfo.rows.length > 0 ? bobbinInfo.rows[0].fid : null;
//         const product_type = bobbinInfo.rows.length > 0 ? bobbinInfo.rows[0].product_type : null;

//         // Step 5: Build the INSERT for qc_entry_temp with only configured fields
//         // Start with identity columns for the colored bobbin
//         const insertColumns = ['bobbin_no', 'bobbin_fid', 'product_type'];
//         const insertValues = [bobbin_no, bobbin_fid, product_type];

//         // Add only configured QC measurement parameters from parent
//         for (const field of COLORED_BOBBIN_COPY_FIELDS) {
//             const value = parentQcData[field];
//             if (value !== undefined && value !== null && value !== '') {
//                 insertColumns.push(field);
//                 insertValues.push(value);
//             }
//         }

//         const placeholders = insertValues.map((_, i) => `$${i + 1}`).join(', ');

//         await client.query(
//             `INSERT INTO qc_entry_temp (${insertColumns.join(', ')}) VALUES (${placeholders})`,
//             insertValues
//         );

//         await client.query("COMMIT");

//         return {
//             success: true,
//             is_colored: true,
//             copied: true,
//             message: "Colored bobbin QC parameters copied successfully."
//         };

//     } catch (error) {
//         await client.query("ROLLBACK");
//         console.error('[ColoredBobbinQC] Error:', error.message);
//         throw error;
//     } finally {
//         client.release();
//     }
// };


/**
 * MBend parameters copied from a REWOUND bobbin's parent QC record
 * into the rewound (child) bobbin's qc_entry_temp row.
 */
const REWINDING_BOBBIN_COPY_FIELDS = [
    // MFD
    'mfd_1310_top',

    // Effective area
    'effective_area_1310', 'effective_area_1550',

    // Cut-off & MAC
    'cut_off_top', 'cut_off_bottom', 'cable_cut_off', 'mac_value',

    // Geometry
    'clad_dia_top', 'clad_dia_bottom',
    'core_clad_concentricity_top', 'core_clad_concentricity_bottom',
    'clad_ovality_top', 'clad_ovality_bottom',
    'core_dia_top', 'core_dia_bottom',
    'core_ovality_top', 'core_ovality_bottom',
    'primary_coating_dia_top', 'primary_coating_dia_bottom',
    'secondary_coating_dia_bottom','secondary_coating_dia_top',
    'primary_coating_concentricity_top', 'primary_coating_concentricity_bottom',
    'secondary_coating_concentricity_top', 'secondary_coating_concentricity_bottom',
    'coating_ovality_top', 'coating_ovality_bottom',

    // Curl
    'fiber_curl_top', 'fiber_curl_bottom',
    'curl_defection_top', 'curl_defection_bottom',

    // Dispersion
    'zero_disp_wave', 'slope_zero_disp',
    'disp_1550', 'disp_1285_1330', 'disp_1270_1340', 'disp_1575',
    'disp_1460', 'disp_1490', 'slope_1490','slope_1550','slope_1290',
    'cd_1460', 'disp_1625', 'disp_1570', 'disp_1260', 'disp_slope',
    'disp_1270_1360',

    // PMD
    'pmd_1310', 'pmd_1550',

    // MBend
    'm_100t_50mm_1550', 'm_100t_50mm_1310', 'm_100t_50mm_1625',
    'm_100t_60mm_1550', 'm_100t_60mm_1310', 'm_100t_60mm_1625',
    'm_1t_32mm_1550', 'm_1t_32mm_1310', 'm_1t_32mm_1625',
    'm_10t_30mm_1550', 'm_10t_30mm_1310', 'm_10t_30mm_1625',
    'm_1t_20mm_1550', 'm_1t_20mm_1310', 'm_1t_20mm_1625',
    'm_1t_15mm_1550', 'm_1t_15mm_1310', 'm_1t_15mm_1625',
    'm_1t_10mm_1550', 'm_1t_10mm_1310', 'm_1t_10mm_1625',
];

const isEmptyValue = (v) => v === null || v === undefined || String(v).trim() === '';

/**
 * Writes parent QC values into the child bobbin's qc_entry_temp row.
 * Shared by the COLORED flow and the REWINDING (MBend) flow.
 *
 * - No child row yet  -> INSERT a new row with every parent value that is present.
 * - Child row exists  -> fill ONLY the parameters that are empty on the child and
 *                        present on the parent. A value already on the child is
 *                        kept (listed in skipped_fields), never replaced.
 *                        bobbin_fid / product_type of an existing row are not touched.
 * - Nothing to fill   -> no write at all (repeat scans are no-ops).
 *
 * Must be called inside the caller's transaction (client).
 */
const fillChildQcTemp = async (client, { bobbin_no, bobbin_fid, product_type, fields, parentRow }) => {
    const existing = await client.query(
        `SELECT ${fields.join(', ')} FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1 FOR UPDATE`,
        [bobbin_no]
    );

    // ── No child row: insert a new one ──
    if (existing.rows.length === 0) {
        // qc_entry_temp.bobbin_fid is UNIQUE NOT NULL — cannot insert without it
        if (!bobbin_fid) {
            return { action: 'none', copied_fields: [], skipped_fields: [], reason: 'fid_missing' };
        }

        const insertColumns = ['bobbin_no', 'bobbin_fid', 'product_type'];
        const insertValues = [bobbin_no, bobbin_fid, product_type];
        const copied_fields = [];
        for (const field of fields) {
            const value = parentRow[field];
            if (!isEmptyValue(value)) {
                insertColumns.push(field);
                insertValues.push(value);
                copied_fields.push(field);
            }
        }

        const placeholders = insertValues.map((_, i) => `$${i + 1}`).join(', ');
        // DO NOTHING: if a parallel scan inserted the row a moment ago, keep that row.
        const insertResult = await client.query(
            `INSERT INTO qc_entry_temp (${insertColumns.join(', ')})
             VALUES (${placeholders})
             ON CONFLICT (bobbin_no) DO NOTHING`,
            insertValues
        );
        if (insertResult.rowCount === 0) {
            return { action: 'none', copied_fields: [], skipped_fields: [], reason: 'row_created_concurrently' };
        }
        return { action: 'inserted', copied_fields, skipped_fields: [] };
    }

    // ── Child row exists: fill only empty parameters ──
    const childRow = existing.rows[0];
    const copied_fields = [];
    const skipped_fields = [];
    for (const field of fields) {
        if (isEmptyValue(parentRow[field])) continue;          // parent has nothing to give
        if (!isEmptyValue(childRow[field])) {                  // child already has a value -> keep it
            skipped_fields.push(field);
            continue;
        }
        copied_fields.push(field);
    }

    if (copied_fields.length === 0) {
        return { action: 'none', copied_fields, skipped_fields };
    }

    const setClauses = copied_fields.map((col, i) => `${col} = $${i + 1}`).join(', ');
    const updateValues = copied_fields.map(col => parentRow[col]);
    updateValues.push(bobbin_no);
    await client.query(
        `UPDATE qc_entry_temp SET ${setClauses} WHERE bobbin_no = $${updateValues.length}`,
        updateValues
    );
    return { action: 'filled', copied_fields, skipped_fields };
};

/**
 * Handles QC parameter copy for derived bobbins (colored OR rewound).
 *
 * Flow:
 * 0. If bobbin is in pt_entry → skip
 * 1. If bobbin is in coloring_entry → COLORED flow (unchanged):
 *      copy COLORED_BOBBIN_COPY_FIELDS from parent QC (qc_entry) into qc_entry_temp
 *      via fillChildQcTemp (insert if missing; if present, fill only EMPTY parameters)
 * 1R. Else if bobbin is in rewinding_entry → REWINDING flow:
 *      R1. get parent_bobbin_no from rewinding_entry
 *      R2. parent must exist in bobbin_entries
 *      R3. parent's qc_entry_temp.reason -> rew_reason_master.is_copy
 *            is_copy = true -> FULL copy: COLORED_BOBBIN_COPY_FIELDS from parent's qc_entry_temp
 *            otherwise      -> MBEND copy: 21 MBend columns from qc_entry (fallback qc_entry_temp)
 *      R4. child fid + product_type from bobbin_entries
 *      R5. fillChildQcTemp: insert if missing; if present, fill only EMPTY columns
 * Else → not colored / not rewound → skip
 *
 * Both flows skip entirely when the child is already finalized in qc_entry.
 * Both flows use fillChildQcTemp, so values already on the child are never replaced.
 */
export const handleColoredBobbinQcS = async (bobbin_no) => {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        // Step 0: If bobbin is already in pt_entry, colored/rewinding logic should not run
        const ptEntryCheck = await client.query(
            `SELECT bobbin_no FROM pt_entry WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );
        if (ptEntryCheck.rows.length > 0) {
            await client.query("COMMIT");
            return {
                success: true,
                is_colored: false,
                copied: false,
                message: "Bobbin found in pt_entry — colored bobbin logic skipped."
            };
        }

        // Step 1: Check if bobbin exists in coloring_entry
        const coloringResult = await client.query(
            `SELECT bobbin_no, parent_bobbin_no, master_parent_bobbin_no, is_sample, current_color, colouring_id, machine_no
               FROM coloring_entry WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );

        if (coloringResult.rows.length === 0) {
            // ===== Step 1R: Not colored — check if it is a REWOUND bobbin =====

            // R1: Get parent_bobbin_no from rewinding_entry
            // Use the master (PT-origin) parent for QC copy; fall back to the
            // immediate parent_bobbin_no when master is null / undefined / empty.
            // The filter tests the coalesced value so a row with only a master
            // (and a null parent_bobbin_no) is still picked up.
            const rewindingResult = await client.query(
                `SELECT COALESCE(NULLIF(TRIM(master_parent_bobbin_no), ''), parent_bobbin_no) AS parent_bobbin_no
                   FROM rewinding_entry
                  WHERE bobbin_no = $1
                    AND COALESCE(is_scrap, false) = false
                    AND COALESCE(NULLIF(TRIM(master_parent_bobbin_no), ''), parent_bobbin_no) IS NOT NULL
                  ORDER BY created_at DESC
                  LIMIT 1`,
                [bobbin_no]
            );

            if (rewindingResult.rows.length === 0) {
                // Neither colored nor rewound — skip entirely (same as before)
                await client.query("COMMIT");
                return {
                    success: true,
                    is_colored: false,
                    is_rewinding: false,
                    copied: false
                };
            }

            const rew_parent_bobbin_no = rewindingResult.rows[0].parent_bobbin_no;

            // R2: Parent must exist in bobbin_entries
            const parentEntry = await client.query(
                `SELECT bobbin_no FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
                [rew_parent_bobbin_no]
            );
            if (parentEntry.rows.length === 0) {
                await client.query("COMMIT");
                return {
                    success: true,
                    is_colored: false,
                    is_rewinding: true,
                    copied: false,
                    message: "Parent bobbin not found in bobbin_entries: " + rew_parent_bobbin_no
                };
            }

            // R3a: Parent's qc_entry_temp row — gives the REW reason and, for a full
            // copy, the parameter values (reason and values come from the same row).
            const parentTempRes = await client.query(
                `SELECT reason, ${COLORED_BOBBIN_COPY_FIELDS.join(', ')}
                   FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
                [rew_parent_bobbin_no]
            );
            const parentTempRow = parentTempRes.rows[0] || null;
            const parent_reason = isEmptyValue(parentTempRow?.reason) ? null : String(parentTempRow.reason).trim();

            // R3b: rew_reason_master.is_copy for that reason (case / outer spaces ignored,
            // matching the table's unique index). is_disable is ignored on purpose: it
            // only hides the reason from the dropdown. Any lookup error (e.g. table not
            // created yet) falls back to an MBend-only copy — the SAVEPOINT keeps the
            // error from aborting this transaction.
            let is_copy = false;
            if (parent_reason) {
                await client.query("SAVEPOINT rew_reason_lookup");
                try {
                    const reasonRes = await client.query(
                        `SELECT is_copy FROM rew_reason_master
                          WHERE LOWER(TRIM(reason)) = LOWER(TRIM($1)) LIMIT 1`,
                        [parent_reason]
                    );
                    is_copy = reasonRes.rows[0]?.is_copy === true;
                    await client.query("RELEASE SAVEPOINT rew_reason_lookup");
                } catch (reasonErr) {
                    await client.query("ROLLBACK TO SAVEPOINT rew_reason_lookup");
                    console.error(`[ColoredBobbinQC] rew_reason_master lookup failed for reason "${parent_reason}" (MBend-only copy):`, reasonErr.message);
                }
            }

            // R3c: Field list + parent values
            //   is_copy = true  -> FULL copy: all COLORED_BOBBIN_COPY_FIELDS (includes the 21 MBend)
            //                      from the parent's qc_entry_temp
            //   otherwise       -> MBEND copy (unchanged): 21 MBend columns,
            //                      from qc_entry first, fallback qc_entry_temp
            const copy_mode = is_copy ? 'full' : 'mbend';
            const rewFields = is_copy ? COLORED_BOBBIN_COPY_FIELDS : REWINDING_BOBBIN_COPY_FIELDS;
            let parentMbend = null;
            let parent_qc_source = null;

            if (is_copy) {
                parentMbend = parentTempRow;          // exists: the reason came from it
                parent_qc_source = 'qc_entry_temp';
            } else {
                const parentFinal = await client.query(
                    `SELECT ${REWINDING_BOBBIN_COPY_FIELDS.join(', ')} FROM qc_entry WHERE bobbin_no = $1 LIMIT 1`,
                    [rew_parent_bobbin_no]
                );
                if (parentFinal.rows.length > 0) {
                    parentMbend = parentFinal.rows[0];
                    parent_qc_source = 'qc_entry';
                } else if (parentTempRow) {
                    parentMbend = parentTempRow;
                    parent_qc_source = 'qc_entry_temp';
                }
            }

            if (!parentMbend) {
                await client.query("COMMIT");
                return {
                    success: true,
                    is_colored: false,
                    is_rewinding: true,
                    copied: false,
                    message: "Parent QC record not found for parent bobbin: " + rew_parent_bobbin_no
                };
            }

            // R4: Rewound (child) bobbin's fid + product_type
            const childInfo = await client.query(
                `SELECT fid, product_type FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
                [bobbin_no]
            );
            const child_fid = childInfo.rows[0]?.fid ?? null;
            const child_product_type = childInfo.rows[0]?.product_type ?? null;
            // (FID is only required when a new row must be inserted — checked in fillChildQcTemp)

            // R4.5: Check if rewound bobbin already finalized in qc_entry
            const existingInQcEntry = await client.query(
                `SELECT bobbin_no FROM qc_entry WHERE bobbin_no = $1 LIMIT 1`,
                [bobbin_no]
            );
            if (existingInQcEntry.rows.length > 0) {
                // Already finalized — do NOT copy parent MBend data again
                await client.query("COMMIT");
                return {
                    success: true,
                    is_colored: false,
                    is_rewinding: true,
                    copied: false,
                    existing: true,
                    message: "Rewound bobbin already finalized in qc_entry — skip copy."
                };
            }

            // R5: Insert new row, or fill only EMPTY columns (of the chosen list) of the existing row
            const rewFill = await fillChildQcTemp(client, {
                bobbin_no,
                bobbin_fid: child_fid,
                product_type: child_product_type,
                fields: rewFields,
                parentRow: parentMbend
            });

            // R6: Commit + return
            await client.query("COMMIT");
            return {
                success: true,
                is_colored: false,
                is_rewinding: true,
                copied: rewFill.copied_fields.length > 0,
                action: rewFill.action,               // 'inserted' | 'filled' | 'none'
                parent_bobbin_no: rew_parent_bobbin_no,
                parent_qc_source,
                parent_reason,
                is_copy,
                copy_mode,                            // 'full' | 'mbend'
                copied_fields: rewFill.copied_fields,
                skipped_fields: rewFill.skipped_fields,
                message: rewFill.reason === 'fid_missing'
                    ? "FID missing in bobbin_entries for rewound bobbin: " + bobbin_no
                    : `Rewound bobbin (${copy_mode === 'full' ? `reason ${parent_reason}, full copy` : 'MBend only'}): ${rewFill.copied_fields.length} parameter(s) ${rewFill.action === 'inserted' ? 'inserted' : 'filled'} from parent ${rew_parent_bobbin_no}, ${rewFill.skipped_fields.length} kept (already had a value).`
            };
        }

        // ===== COLORED flow (unchanged) =====
        const coloringRecord = coloringResult.rows[0];
        // Use the master (PT-origin) parent for QC copy; fall back to the
        // immediate parent_bobbin_no when master is null / undefined / empty.
        const parent_bobbin_no = !isEmptyValue(coloringRecord.master_parent_bobbin_no)
            ? String(coloringRecord.master_parent_bobbin_no).trim()
            : coloringRecord.parent_bobbin_no;

        // Validate parent_bobbin_no exists
        if (!parent_bobbin_no) {
            await client.query("COMMIT");
            return {
                success: true,
                is_colored: true,
                copied: false,
                message: "Colored bobbin found but parent_bobbin_no is missing."
            };
        }

        // Validate parent bobbin exists in bobbin_entries
        const coloredParentEntry = await client.query(
            `SELECT bobbin_no FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
            [parent_bobbin_no]
        );
        if (coloredParentEntry.rows.length === 0) {
            await client.query("COMMIT");
            return {
                success: true,
                is_colored: true,
                copied: false,
                message: "Parent bobbin not found in bobbin_entries: " + parent_bobbin_no
            };
        }

        // Step 2: Check if colored bobbin already has data in qc_entry
        const existingTemp = await client.query(
            `SELECT bobbin_no FROM qc_entry WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );
        if (existingTemp.rows.length > 0) {
            // Already exists — do NOT copy parent QC data again
            await client.query("COMMIT");
            return {
                success: true,
                is_colored: true,
                copied: false,
                existing: true
            };
        }

        // Step 3: Find parent QC record — only from qc_entry (finalized)
        const parentQcFinal = await client.query(
            `SELECT * FROM qc_entry WHERE bobbin_no = $1 LIMIT 1`,
            [parent_bobbin_no]
        );

        if (parentQcFinal.rows.length === 0) {
            // Parent QC record not found in qc_entry — cannot copy
            await client.query("COMMIT");
            return {
                success: true,
                is_colored: true,
                copied: false,
                message: "Parent QC record not found in qc_entry for parent bobbin: " + parent_bobbin_no
            };
        }
        const parentQcData = parentQcFinal.rows[0];

        // Step 4: Get colored bobbin's identifying info from bobbin_entries
        const bobbinInfo = await client.query(
            `SELECT fid, product_type FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );
        const bobbin_fid = bobbinInfo.rows.length > 0 ? bobbinInfo.rows[0].fid : null;
        const product_type = bobbinInfo.rows.length > 0 ? bobbinInfo.rows[0].product_type : null;

        // Step 5: Insert new row, or fill only EMPTY configured parameters of the existing row
        const colFill = await fillChildQcTemp(client, {
            bobbin_no,
            bobbin_fid,
            product_type,
            fields: COLORED_BOBBIN_COPY_FIELDS,
            parentRow: parentQcData
        });

        // Step 6: Colour Dia (secondary_coating_dia_top) — sample bobbin handling.
        // secondary_coating_dia_top is intentionally NOT in COLORED_BOBBIN_COPY_FIELDS,
        // so it is never copied from the parent. For coloured bobbins it is sourced here:
        //   - SAMPLE bobbin (coloring_entry.is_sample = true): Colour Dia must be measured
        //     by hand -> alert if the value is still empty.
        //   - NON-SAMPLE bobbin: inherit Colour Dia from the first (earliest colouring_id)
        //     sample bobbin of the SAME current_color. If that sample's value is empty,
        //     alert to test the sample first. If no sample exists for the colour, skip.
        // In all cases: if the scanned bobbin already has a Colour Dia value, do nothing.
        let color_dia_alert = false;
        let color_dia_message = null;
        let color_dia_copied = false;
        let color_dia_copied_from = null;

        const is_sample = coloringRecord.is_sample === true;
        const current_color = coloringRecord.current_color;
        const colouring_id = coloringRecord.colouring_id;
        const machine_no = coloringRecord.machine_no;

        // Current Colour Dia value on the scanned bobbin's qc_entry_temp row (if the row exists)
        const childDiaRes = await client.query(
            `SELECT secondary_coating_dia_top FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );
        const childHasColorDia = childDiaRes.rows.length > 0
            && !isEmptyValue(childDiaRes.rows[0].secondary_coating_dia_top);

        if (is_sample) {
            // Sample bobbin: Colour Dia is measured manually. Alert only if still empty.
            if (!childHasColorDia) {
                color_dia_alert = true;
                color_dia_message = `${bobbin_no} is the sample colour bobbin — please do the Colour Dia test for it.`;
            }
        } else if (!childHasColorDia) {
            // Non-sample bobbin with no Colour Dia yet: inherit from the first sample
            // bobbin of the same colour AND same machine (earliest colouring_id before this one).
            const sampleSibRes = await client.query(
                `SELECT bobbin_no
                   FROM coloring_entry
                  WHERE COALESCE(is_sample, false) = true
                    AND current_color = $1
                    AND colouring_id < $2
                    AND machine_no = $3
                    AND COALESCE(is_scrap, false) = false
                    AND bobbin_no IS NOT NULL
                    AND bobbin_no <> ''
                  ORDER BY colouring_id ASC
                  LIMIT 1`,
                [current_color, colouring_id, machine_no]
            );

            if (sampleSibRes.rows.length > 0) {
                const sample_bobbin_no = sampleSibRes.rows[0].bobbin_no;
                const sampleDiaRes = await client.query(
                    `SELECT secondary_coating_dia_top FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
                    [sample_bobbin_no]
                );
                const sampleDia = sampleDiaRes.rows[0]?.secondary_coating_dia_top;

                if (!isEmptyValue(sampleDia)) {
                    // Sample has a value -> copy it into the scanned bobbin.
                    // rowCount guard: the scanned row may be absent (e.g. fid_missing).
                    const updDia = await client.query(
                        `UPDATE qc_entry_temp SET secondary_coating_dia_top = $1 WHERE bobbin_no = $2`,
                        [sampleDia, bobbin_no]
                    );
                    if (updDia.rowCount > 0) {
                        color_dia_copied = true;
                        color_dia_copied_from = sample_bobbin_no;
                    }
                } else {
                    // Sample exists but its Colour Dia is empty -> test the sample first.
                    color_dia_alert = true;
                    color_dia_message = `${sample_bobbin_no} is the sample colour bobbin — please do the Colour Dia test for it first.`;
                }
            }
            // No sample sibling found for this colour -> skip silently.
        }

        await client.query("COMMIT");
        return {
            success: true,
            is_colored: true,
            copied: colFill.copied_fields.length > 0,
            action: colFill.action,                   // 'inserted' | 'filled' | 'none'
            copied_fields: colFill.copied_fields,
            skipped_fields: colFill.skipped_fields,
            color_dia_alert,                          // true -> show color_dia_message to operator
            color_dia_message,
            color_dia_copied,                         // true -> secondary_coating_dia_top inherited
            color_dia_copied_from,                    // sample bobbin_no the value came from
            message: colFill.reason === 'fid_missing'
                ? "FID missing in bobbin_entries for colored bobbin: " + bobbin_no
                : `Colored bobbin QC: ${colFill.copied_fields.length} parameter(s) ${colFill.action === 'inserted' ? 'inserted' : 'filled'} from parent ${parent_bobbin_no}, ${colFill.skipped_fields.length} kept (already had a value).`
        };
    } catch (error) {
        await client.query("ROLLBACK");
        console.error('[ColoredBobbinQC] Error:', error.message);
        throw error;
    } finally {
        client.release();
    }
};
