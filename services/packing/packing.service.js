import pool from "../../db/postgres.js";
import { validateBobbinAgainstSpec } from "../../utils/specValidator.js";

/* Load the single active spec for an order's PO (spec_master.po_number = order_no)
   together with its mandatory parameter list. Returns null if none / more than one.
   fiber_color_name is joined in the same way the allocation engine does, so the
   colour match in the validator works identically. */
const loadSpecForOrder = async (order_no) => {
    const specRes = await pool.query(
        `SELECT sm.*, bc.bobbin_color_name AS fiber_color_name
         FROM spec_master sm
         LEFT JOIN bobbin_color bc ON CAST(NULLIF(sm.fiber_color, '') AS INTEGER) = bc.bobbin_color_id
         WHERE sm.po_number = $1 AND sm.is_active = TRUE
         ORDER BY sm.spec_id ASC`,
        [order_no]
    );

    if (specRes.rows.length === 0) return { spec: null, count: 0, mandatoryParams: [] };
    if (specRes.rows.length > 1) return { spec: specRes.rows[0], count: specRes.rows.length, mandatoryParams: [] };

    const spec = specRes.rows[0];
    const manRes = await pool.query(
        `SELECT mandatory_params FROM spec_mandatory WHERE spec_id = $1`,
        [spec.spec_id]
    );
    const mandatoryParams = manRes.rows.length > 0 && Array.isArray(manRes.rows[0].mandatory_params)
        ? manRes.rows[0].mandatory_params
        : [];

    return { spec, count: 1, mandatoryParams };
};

/* Build the fail payload returned to the UI so it can show the popup. */
const buildSpecFailResult = (bobbin_no, fail) => {
    const f = fail || {};
    let message;
    if (f.parameter) {
        const range = `${f.min ?? '—'} to ${f.max ?? '—'}`;
        message = `Bobbin ${bobbin_no} failed spec on ${f.parameter}: ${f.reason} (value ${f.qc_value ?? 'NULL'}, allowed ${range}).`;
    } else {
        message = `Bobbin ${bobbin_no} failed spec: ${f.reason}`;
    }
    return {
        success: false,
        spec_fail: true,
        status: 400,
        failed_parameter: f.parameter || null,
        qc_value: f.qc_value ?? null,
        spec_min: f.min ?? null,
        spec_max: f.max ?? null,
        reason: f.reason || 'Spec validation failed',
        message,
    };
};

/* QC params (from qc_entry, joined on bobbin_entries.fid = qc_entry.bobbin_fid)
   shown against each scanned bobbin. pmd_1310 is aliased to pmd. */
const QC_SELECT = `
    q.avg_lsa_atn_1310, q.avg_lsa_atn_1550, q.avg_lsa_atn_1625, q.avg_lsa_atn_1383,
    q.cut_off_top, q.mfd_1310_top, q.clad_dia_top, q.core_dia_top,
    q.core_clad_concentricity_top, q.clad_ovality_top, q.primary_coating_dia_top,
    q.secondary_coating_dia_top, q.primary_coating_concentricity_top,
    q.secondary_coating_concentricity_top, q.coating_ovality_top, q.fiber_curl_top,
    q.zero_disp_wave, q.slope_zero_disp, q.disp_1550, q.disp_1625, q.pmd_1310 AS pmd`;

const QC_KEYS = [
    "avg_lsa_atn_1310", "avg_lsa_atn_1550", "avg_lsa_atn_1625", "avg_lsa_atn_1383",
    "cut_off_top", "mfd_1310_top", "clad_dia_top", "core_dia_top",
    "core_clad_concentricity_top", "clad_ovality_top", "primary_coating_dia_top",
    "secondary_coating_dia_top", "primary_coating_concentricity_top",
    "secondary_coating_concentricity_top", "coating_ovality_top", "fiber_curl_top",
    "zero_disp_wave", "slope_zero_disp", "disp_1550", "disp_1625", "pmd",
];

/* Billing length = floor(optical_length / b_l_ratio) * b_l_ratio.
   e.g. optical 50.6 with ratio 2.1 → floor(24.09)=24 → 24*2.1 = 50.4
   (epsilon guards the exact-multiple case against float error). */
export const computeBillingLength = (opticalLength, ratio) => {
    const o = Number(opticalLength);
    const r = Number(ratio);
    if (!Number.isFinite(o) || !Number.isFinite(r) || r <= 0) return null;
    const bl = Math.floor(o / r + 1e-9) * r;
    return Math.round(bl * 1000) / 1000;
};

export const getOrderForPackingS = async (order_no) => {
    const result = await pool.query(
        `SELECT * FROM packing_order WHERE order_no = $1`,
        [order_no]
    );

    if (result.rows.length === 0) {
        return null;
    }

    // Spec gate: an active spec must exist for this order's PO before packing can start.
    const { count } = await loadSpecForOrder(order_no);
    if (count === 0) {
        return { error: 'NO_SPEC', message: `No active specification found for order ${order_no}. Please create a spec first, then come back to pack.` };
    }
    if (count > 1) {
        return { error: 'MULTI_SPEC', message: `Multiple active specifications found for order ${order_no}. Please keep only one active spec for this PO.` };
    }

    return result.rows[0];
};

export const validateBobbinForPackingS = async (bobbin_no, order_no) => {
    // Check bobbin exists (+ QC params for display against the bobbin)
    const bobbinResult = await pool.query(
        `SELECT b.bobbin_no, b.fid, b.fiber_length, b.optical_length, b.is_qc_out, b.dispatch_status,
                b.lock, b.lock_reason, b.product_type, b.final_grade,
                b.pt_strain, b.preform_vendor_id, b.fiber_color, b.coating_type,
                ${QC_SELECT}
         FROM bobbin_entries b
         LEFT JOIN qc_entry q ON b.fid = q.bobbin_fid
         WHERE b.bobbin_no = $1
         LIMIT 1`,
        [bobbin_no]
    );

    if (bobbinResult.rows.length === 0) {
        return { success: false, message: "Bobbin not found." };
    }

    const bobbin = bobbinResult.rows[0];

    // Locked bobbins cannot be packed
    if (bobbin.lock === true) {
        return { success: false, message: `Bobbin is locked${bobbin.lock_reason ? `: ${bobbin.lock_reason}` : "."}` };
    }

    if (bobbin.is_qc_out !== true) {
        return { success: false, message: "Bobbin is not QC Out." };
    }

    if (bobbin.dispatch_status !== "NO") {
        return { success: false, message: `Bobbin already has dispatch status: ${bobbin.dispatch_status}.` };
    }

    // Check not already packed in this order
    const packCheck = await pool.query(
        `SELECT packing_order_bobbin_id FROM packing_order_bobbin WHERE packing_order = $1 AND bobbin_no = $2`,
        [order_no, bobbin_no]
    );

    if (packCheck.rows.length > 0) {
        return { success: false, message: "Bobbin already packed in this order." };
    }

    // Spec validation against the order's PO spec (spec_master.po_number = order_no)
    const { spec, count, mandatoryParams } = await loadSpecForOrder(order_no);
    if (count === 0) {
        return { success: false, message: `No active specification found for order ${order_no}. Please create a spec first.` };
    }
    if (count > 1) {
        return { success: false, message: `Multiple active specifications found for order ${order_no}. Please keep only one active spec.` };
    }

    // Load the full QC row (the display subset above does not carry every min_/max_ param)
    const qcRow = await pool.query(`SELECT * FROM qc_entry WHERE bobbin_no = $1 LIMIT 1`, [bobbin_no]);
    const qcData = qcRow.rows[0] || {};

    const verdict = validateBobbinAgainstSpec(bobbin, qcData, spec, mandatoryParams);
    if (!verdict.passed) {
        return buildSpecFailResult(bobbin_no, verdict.fail);
    }

    const data = {
        bobbin_no: bobbin.bobbin_no,
        fiber_length: bobbin.fiber_length,
        optical_length: bobbin.optical_length,
        product_type: bobbin.product_type,
        final_grade: bobbin.final_grade,
    };
    QC_KEYS.forEach((k) => { data[k] = bobbin[k]; });

    return { success: true, data };
};

export const submitPackingS = async (payload) => {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const { order_no, bobbins } = payload;

        // Validation: Check if this order is already packed
        const orderCheck = await client.query(
            `SELECT is_packed FROM packing_order WHERE order_no = $1`,
            [order_no]
        );

        if (orderCheck.rows.length === 0) {
            throw new Error("Packing order not found.");
        }

        if (orderCheck.rows[0].is_packed === true) {
            throw new Error("This packing order is already completed. Cannot pack again.");
        }

        // Validation: locked bobbins cannot be packed (rolls back the whole submit)
        const bobbinNos = (bobbins || []).map((b) => b.bobbin_no);
        if (bobbinNos.length > 0) {
            const lockedCheck = await client.query(
                `SELECT bobbin_no FROM bobbin_entries WHERE bobbin_no = ANY($1) AND lock = TRUE`,
                [bobbinNos]
            );
            if (lockedCheck.rows.length > 0) {
                const lockedNos = lockedCheck.rows.map((r) => r.bobbin_no).join(", ");
                throw new Error(`Bobbin(s) locked: ${lockedNos}. Cannot pack.`);
            }
        }

        for (const bobbin of bobbins) {
            await client.query(
                `INSERT INTO packing_order_bobbin (packing_order, bobbin_no, length_km, billing_length, box_no, stack_no)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [order_no, bobbin.bobbin_no, bobbin.length_km, bobbin.billing_length ?? null, bobbin.box_no, bobbin.stack_no]
            );

            await client.query(
                `UPDATE bobbin_entries SET dispatch_status = 'PACKED' WHERE bobbin_no = $1`,
                [bobbin.bobbin_no]
            );

            // Check if this bobbin occupies a tray position; if so, delete that row.
            // If no tray_position row exists for this bobbin, skip.
            await client.query(
                `DELETE FROM tray_position WHERE bobbin_no = $1`,
                [bobbin.bobbin_no]
            );
        }

        // Mark packing order as packed
        await client.query(
            `UPDATE packing_order SET is_packed = TRUE, updated_at = CURRENT_TIMESTAMP WHERE order_no = $1`,
            [order_no]
        );

        await client.query("COMMIT");
        return { success: true, message: "Packing list saved successfully." };

    } catch (error) {
        await client.query("ROLLBACK");
        if (error.code === '23505') {
            const match = error.detail?.match(/bobbin_no.*?=(.*?)\)/);
            const dup = match ? match[1].trim() : 'unknown';
            throw new Error(`Bobbin ${dup} already packed in this order.`);
        }
        throw error;
    } finally {
        client.release();
    }
};

export const getPackingListHistoryS = async () => {
    const result = await pool.query(`
        SELECT
            po.order_no,
            po.customer_name,
            po.is_packed,
            COUNT(pob.packing_order_bobbin_id) AS total_bobbins,
            COALESCE(SUM(pob.length_km), 0) AS total_km,
            COALESCE(SUM(pob.billing_length), 0) AS total_billing,
            MAX(pob.box_no) AS total_boxes,
            MAX(pob.stack_no) AS total_stacks,
            po.created_at
        FROM packing_order po
        LEFT JOIN packing_order_bobbin pob ON pob.packing_order = po.order_no
        GROUP BY po.order_no, po.customer_name, po.is_packed, po.created_at
        HAVING COUNT(pob.packing_order_bobbin_id) > 0
        ORDER BY po.created_at DESC
    `);
    return result.rows;
};

export const getPackingListViewS = async (order_no) => {
    // Get order header
    const orderResult = await pool.query(
        `SELECT * FROM packing_order WHERE order_no = $1`,
        [order_no]
    );

    if (orderResult.rows.length === 0) {
        throw new Error("Packing order not found.");
    }

    // Get all bobbins packed in this order (+ QC params for display)
    const bobbinResult = await pool.query(`
        SELECT
            pob.packing_order_bobbin_id, pob.bobbin_no, pob.length_km, pob.billing_length, pob.box_no, pob.stack_no,
            be.fid, be.fiber_length, be.product_type, be.final_grade, be.spool_id, be.preform_id,
            ${QC_SELECT}
        FROM packing_order_bobbin pob
        LEFT JOIN bobbin_entries be ON be.bobbin_no = pob.bobbin_no
        LEFT JOIN qc_entry q ON be.fid = q.bobbin_fid
        WHERE pob.packing_order = $1
        ORDER BY pob.box_no, pob.stack_no, pob.bobbin_no
    `, [order_no]);

    return {
        header: orderResult.rows[0],
        bobbins: bobbinResult.rows,
    };
};

export const deletePackingBobbinS = async (packing_order_bobbin_id) => {
    // Find the record first to get bobbin_no
    const existing = await pool.query(
        `SELECT * FROM packing_order_bobbin WHERE packing_order_bobbin_id = $1`,
        [packing_order_bobbin_id]
    );

    if (existing.rowCount === 0) {
        return { success: false, status: 404, message: "Bobbin record not found" };
    }

    const bobbin_no = existing.rows[0].bobbin_no;

    // A finalized (submitted) order is read-only
    const orderState = await pool.query(
        `SELECT is_packed FROM packing_order WHERE order_no = $1`,
        [existing.rows[0].packing_order]
    );
    if (orderState.rowCount > 0 && orderState.rows[0].is_packed === true) {
        return { success: false, status: 400, message: "This packing order is already submitted. Cannot remove bobbins." };
    }

    // Validate dispatch_status is PACKED before removing
    const bobbinEntry = await pool.query(
        `SELECT dispatch_status FROM bobbin_entries WHERE bobbin_no = $1`,
        [bobbin_no]
    );

    if (bobbinEntry.rowCount > 0 && bobbinEntry.rows[0].dispatch_status !== 'PACKED') {
        return { success: false, status: 400, message: `Cannot remove bobbin. Dispatch status is '${bobbinEntry.rows[0].dispatch_status}', expected 'PACKED'.` };
    }

    // Delete from packing
    await pool.query(
        `DELETE FROM packing_order_bobbin WHERE packing_order_bobbin_id = $1`,
        [packing_order_bobbin_id]
    );

    // Reset dispatch_status to 'NO' in bobbin_entries
    await pool.query(
        `UPDATE bobbin_entries SET dispatch_status = 'NO' WHERE bobbin_no = $1`,
        [bobbin_no]
    );

    return { success: true, message: "Bobbin removed and dispatch status reset" };
};

export const deletePackingBoxS = async (order_no, stack_no, box_no) => {
    // Find all bobbins in this box first
    const existing = await pool.query(
        `SELECT * FROM packing_order_bobbin WHERE packing_order = $1 AND stack_no = $2 AND box_no = $3`,
        [order_no, stack_no, box_no]
    );

    if (existing.rowCount === 0) {
        return { success: false, status: 404, message: "No bobbins found in this box" };
    }

    const bobbinNos = existing.rows.map(b => b.bobbin_no);

    // Validate all bobbins have dispatch_status = PACKED before removing
    const statusCheck = await pool.query(
        `SELECT bobbin_no, dispatch_status FROM bobbin_entries WHERE bobbin_no = ANY($1) AND dispatch_status != 'PACKED'`,
        [bobbinNos]
    );

    if (statusCheck.rowCount > 0) {
        return { success: false, status: 400, message: `Cannot remove box. Some bobbins do not have dispatch status 'PACKED'.` };
    }

    // Delete all bobbins in this box from packing
    await pool.query(
        `DELETE FROM packing_order_bobbin WHERE packing_order = $1 AND stack_no = $2 AND box_no = $3`,
        [order_no, stack_no, box_no]
    );

    // Reset dispatch_status to 'NO' in bobbin_entries for all removed bobbins
    await pool.query(
        `UPDATE bobbin_entries SET dispatch_status = 'NO' WHERE bobbin_no = ANY($1)`,
        [bobbinNos]
    );

    return {
        success: true,
        message: `Box ${box_no} removed. ${existing.rowCount} bobbin(s) deleted and dispatch status reset.`,
        removed_count: existing.rowCount
    };
};

export const addBobbinToPackingS = async (order_no, bobbin_no, stack_no, box_no) => {
    // Check if bobbin already exists in this packing list
    const existing = await pool.query(
        `SELECT * FROM packing_order_bobbin WHERE packing_order = $1 AND bobbin_no = $2`,
        [order_no, bobbin_no]
    );

    if (existing.rowCount > 0) {
        return { success: false, status: 400, message: "Bobbin already exists in this packing list" };
    }

    // Get bobbin details from bobbin_entries (validate it exists and get length)
    const bobbinData = await pool.query(
        `SELECT * FROM bobbin_entries WHERE bobbin_no = $1`,
        [bobbin_no]
    );

    if (bobbinData.rowCount === 0) {
        return { success: false, status: 404, message: "Bobbin not found in system" };
    }

    // Locked bobbins cannot be packed
    if (bobbinData.rows[0].lock === true) {
        const reason = bobbinData.rows[0].lock_reason;
        return { success: false, status: 400, message: `Bobbin ${bobbin_no} is locked${reason ? `: ${reason}` : "."}` };
    }

    // Validate dispatch_status is NO before adding
    if (bobbinData.rows[0].dispatch_status !== 'NO') {
        return { success: false, status: 400, message: `Cannot add bobbin. Dispatch status is '${bobbinData.rows[0].dispatch_status}', expected 'NO'.` };
    }

    // Spec validation (server-side safety — same gate as scan-time validation)
    const { spec, count, mandatoryParams } = await loadSpecForOrder(order_no);
    if (count === 0) {
        return { success: false, status: 400, message: `No active specification found for order ${order_no}. Please create a spec first.` };
    }
    if (count > 1) {
        return { success: false, status: 400, message: `Multiple active specifications found for order ${order_no}. Please keep only one active spec.` };
    }
    const qcRow = await pool.query(`SELECT * FROM qc_entry WHERE bobbin_no = $1 LIMIT 1`, [bobbin_no]);
    const verdict = validateBobbinAgainstSpec(bobbinData.rows[0], qcRow.rows[0] || {}, spec, mandatoryParams);
    if (!verdict.passed) {
        return buildSpecFailResult(bobbin_no, verdict.fail);
    }

    // Check box capacity from packing_order
    const orderData = await pool.query(
        `SELECT box_capacity, b_l_ratio, is_packed FROM packing_order WHERE order_no = $1`,
        [order_no]
    );

    if (orderData.rowCount === 0) {
        return { success: false, status: 404, message: "Packing order not found" };
    }

    // A finalized order is read-only
    if (orderData.rows[0].is_packed === true) {
        return { success: false, status: 400, message: "This packing order is already submitted. Cannot add bobbins." };
    }

    const boxCapacity = orderData.rows[0].box_capacity;

    // Count current bobbins in the target box
    const boxCount = await pool.query(
        `SELECT COUNT(*) AS count FROM packing_order_bobbin WHERE packing_order = $1 AND stack_no = $2 AND box_no = $3`,
        [order_no, stack_no, box_no]
    );

    const currentCount = parseInt(boxCount.rows[0].count, 10);

    if (currentCount >= boxCapacity) {
        return { success: false, status: 400, message: `Box ${box_no} is full. Capacity is ${boxCapacity} bobbin(s), currently has ${currentCount}.` };
    }

    const length_km = bobbinData.rows[0].fiber_length || bobbinData.rows[0].length_km || 0;
    const billing_length = computeBillingLength(bobbinData.rows[0].optical_length, orderData.rows[0].b_l_ratio);

    // Insert into packing_order_bobbin
    await pool.query(
        `INSERT INTO packing_order_bobbin (packing_order, bobbin_no, length_km, billing_length, stack_no, box_no) VALUES ($1, $2, $3, $4, $5, $6)`,
        [order_no, bobbin_no, length_km, billing_length, stack_no, box_no]
    );

    // Update dispatch_status to 'PACKED' in bobbin_entries
    await pool.query(
        `UPDATE bobbin_entries SET dispatch_status = 'PACKED' WHERE bobbin_no = $1`,
        [bobbin_no]
    );

    // Release the bobbin from its tray/modula slot if it occupies one (no-op otherwise).
    await pool.query(
        `DELETE FROM tray_position WHERE bobbin_no = $1`,
        [bobbin_no]
    );

    return { success: true, message: `Bobbin ${bobbin_no} added to Stack ${stack_no}, Box ${box_no}` };
};

/* Finalize a packing order: the Submit button only flips is_packed = TRUE.
   Bobbins are already persisted one-by-one as they are scanned. */
export const markOrderPackedS = async (order_no) => {
    const orderRes = await pool.query(
        `SELECT is_packed FROM packing_order WHERE order_no = $1`,
        [order_no]
    );

    if (orderRes.rowCount === 0) {
        return { success: false, status: 404, message: "Packing order not found" };
    }

    if (orderRes.rows[0].is_packed === true) {
        return { success: false, status: 400, message: "This packing order is already submitted." };
    }

    const countRes = await pool.query(
        `SELECT COUNT(*) AS count FROM packing_order_bobbin WHERE packing_order = $1`,
        [order_no]
    );

    if (parseInt(countRes.rows[0].count, 10) === 0) {
        return { success: false, status: 400, message: "Cannot submit: no bobbins packed in this order." };
    }

    await pool.query(
        `UPDATE packing_order SET is_packed = TRUE, updated_at = CURRENT_TIMESTAMP WHERE order_no = $1`,
        [order_no]
    );

    return { success: true, message: "Packing order submitted successfully." };
};
