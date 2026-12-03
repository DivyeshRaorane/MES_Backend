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
    'disp_1460', 'disp_1490', 'slope_1490',
    'cd_1460', 'disp_1625', 'disp_1570', 'disp_1260', 'disp_slope',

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
    'm_100t_50mm_1550', 'm_100t_50mm_1310', 'm_100t_50mm_1625',
    'm_100t_60mm_1550', 'm_100t_60mm_1310', 'm_100t_60mm_1625',
    'm_1t_32mm_1550', 'm_1t_32mm_1310', 'm_1t_32mm_1625',
    'm_10t_30mm_1550', 'm_10t_30mm_1310', 'm_10t_30mm_1625',
    'm_1t_20mm_1550', 'm_1t_20mm_1310', 'm_1t_20mm_1625',
    'm_1t_15mm_1550', 'm_1t_15mm_1310', 'm_1t_15mm_1625',
    'm_1t_10mm_1550', 'm_1t_10mm_1310', 'm_1t_10mm_1625',
];

/**
 * Handles QC parameter copy for derived bobbins (colored OR rewound).
 *
 * Flow:
 * 0. If bobbin is in pt_entry → skip
 * 1. If bobbin is in coloring_entry → COLORED flow (unchanged):
 *      copy COLORED_BOBBIN_COPY_FIELDS from parent QC into qc_entry_temp (insert only)
 * 1R. Else if bobbin is in rewinding_entry → REWINDING flow:
 *      R1. get parent_bobbin_no from rewinding_entry
 *      R2. parent must exist in bobbin_entries
 *      R3. parent MBend values from qc_entry (fallback qc_entry_temp)
 *      R4. child fid + product_type from bobbin_entries
 *      R5. upsert into qc_entry_temp (insert if missing, update if present)
 * Else → not colored / not rewound → skip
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
            `SELECT bobbin_no, parent_bobbin_no FROM coloring_entry WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );

        if (coloringResult.rows.length === 0) {
            // ===== Step 1R: Not colored — check if it is a REWOUND bobbin =====

            // R1: Get parent_bobbin_no from rewinding_entry
            const rewindingResult = await client.query(
                `SELECT parent_bobbin_no
                   FROM rewinding_entry
                  WHERE bobbin_no = $1
                    AND COALESCE(is_scrap, false) = false
                    AND parent_bobbin_no IS NOT NULL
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

            // R3: Parent MBend values — qc_entry first, fallback qc_entry_temp
            const mbendCols = REWINDING_BOBBIN_COPY_FIELDS.join(', ');
            let parentMbend = null;
            let parent_qc_source = null;

            const parentFinal = await client.query(
                `SELECT ${mbendCols} FROM qc_entry WHERE bobbin_no = $1 LIMIT 1`,
                [rew_parent_bobbin_no]
            );
            if (parentFinal.rows.length > 0) {
                parentMbend = parentFinal.rows[0];
                parent_qc_source = 'qc_entry';
            } else {
                const parentTemp = await client.query(
                    `SELECT ${mbendCols} FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
                    [rew_parent_bobbin_no]
                );
                if (parentTemp.rows.length > 0) {
                    parentMbend = parentTemp.rows[0];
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

            // qc_entry_temp.bobbin_fid is UNIQUE NOT NULL — cannot insert without it
            if (!child_fid) {
                await client.query("COMMIT");
                return {
                    success: true,
                    is_colored: false,
                    is_rewinding: true,
                    copied: false,
                    message: "FID missing in bobbin_entries for rewound bobbin: " + bobbin_no
                };
            }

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

            // R5: Build upsert — identity + only non-empty parent MBend values
            const upsertColumns = ['bobbin_no', 'bobbin_fid', 'product_type'];
            const upsertValues = [bobbin_no, child_fid, child_product_type];
            const copied_fields = [];

            for (const field of REWINDING_BOBBIN_COPY_FIELDS) {
                const value = parentMbend[field];
                if (value !== undefined && value !== null && value !== '') {
                    upsertColumns.push(field);
                    upsertValues.push(value);
                    copied_fields.push(field);
                }
            }

            const rewPlaceholders = upsertValues.map((_, i) => `$${i + 1}`).join(', ');
            const updateSet = upsertColumns
                .filter(c => c !== 'bobbin_no')
                .map(c => `${c} = EXCLUDED.${c}`)
                .join(', ');

            const upsertResult = await client.query(
                `INSERT INTO qc_entry_temp (${upsertColumns.join(', ')})
                 VALUES (${rewPlaceholders})
                 ON CONFLICT (bobbin_no) DO UPDATE SET ${updateSet}
                 RETURNING (xmax = 0) AS inserted`,
                upsertValues
            );

            // R6: Commit + return
            await client.query("COMMIT");
            const inserted = upsertResult.rows[0]?.inserted === true;
            return {
                success: true,
                is_colored: false,
                is_rewinding: true,
                copied: true,
                action: inserted ? 'inserted' : 'updated',
                parent_bobbin_no: rew_parent_bobbin_no,
                parent_qc_source,
                copied_fields,
                message: `Rewound bobbin MBend parameters ${inserted ? 'inserted' : 'updated'} from parent ${rew_parent_bobbin_no}.`
            };
        }

        // ===== COLORED flow (unchanged) =====
        const coloringRecord = coloringResult.rows[0];
        const parent_bobbin_no = coloringRecord.parent_bobbin_no;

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

        // Step 3: Find parent QC record
        // Priority: qc_entry (finalized) first, then qc_entry_temp
        let parentQcData = null;
        const parentQcFinal = await client.query(
            `SELECT * FROM qc_entry WHERE bobbin_no = $1 LIMIT 1`,
            [parent_bobbin_no]
        );
        if (parentQcFinal.rows.length > 0) {
            parentQcData = parentQcFinal.rows[0];
        } else {
            // Fallback to qc_entry_temp
            const parentQcTemp = await client.query(
                `SELECT * FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
                [parent_bobbin_no]
            );
            if (parentQcTemp.rows.length > 0) {
                parentQcData = parentQcTemp.rows[0];
            }
        }

        if (!parentQcData) {
            // Parent QC record not found — cannot copy
            await client.query("COMMIT");
            return {
                success: true,
                is_colored: true,
                copied: false,
                message: "Parent QC record not found for parent bobbin: " + parent_bobbin_no
            };
        }

        // Step 4: Get colored bobbin's identifying info from bobbin_entries
        const bobbinInfo = await client.query(
            `SELECT fid, product_type FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
            [bobbin_no]
        );
        const bobbin_fid = bobbinInfo.rows.length > 0 ? bobbinInfo.rows[0].fid : null;
        const product_type = bobbinInfo.rows.length > 0 ? bobbinInfo.rows[0].product_type : null;

        // Step 5: Build the UPSERT for qc_entry_temp with only configured fields
        const insertColumns = ['bobbin_no', 'bobbin_fid', 'product_type'];
        const insertValues = [bobbin_no, bobbin_fid, product_type];
        const copied_fields = [];

        // Add only configured QC measurement parameters from parent
        for (const field of COLORED_BOBBIN_COPY_FIELDS) {
            const value = parentQcData[field];
            if (value !== undefined && value !== null && value !== '') {
                insertColumns.push(field);
                insertValues.push(value);
                copied_fields.push(field);
            }
        }

        const placeholders = insertValues.map((_, i) => `$${i + 1}`).join(', ');
        const updateSet = insertColumns
            .filter(c => c !== 'bobbin_no')
            .map(c => `${c} = EXCLUDED.${c}`)
            .join(', ');

        const upsertResult = await client.query(
            `INSERT INTO qc_entry_temp (${insertColumns.join(', ')})
             VALUES (${placeholders})
             ON CONFLICT (bobbin_no) DO UPDATE SET ${updateSet}
             RETURNING (xmax = 0) AS inserted`,
            insertValues
        );

        await client.query("COMMIT");
        const inserted = upsertResult.rows[0]?.inserted === true;
        return {
            success: true,
            is_colored: true,
            copied: true,
            action: inserted ? 'inserted' : 'updated',
            copied_fields,
            message: `Colored bobbin QC parameters ${inserted ? 'inserted' : 'updated'} successfully.`
        };
    } catch (error) {
        await client.query("ROLLBACK");
        console.error('[ColoredBobbinQC] Error:', error.message);
        throw error;
    } finally {
        client.release();
    }
};
