import pool from "../../../../db/postgres.js";
import { reverseScrapInSAP, findOriginalMaterialDocument } from "./scrap_reversal_sap.js";

/**
 * Scrap reversal for PT, Rewinding and Coloring.
 *
 * Which scrap: always the LATEST entry of the spool (PT) / parent bobbin
 * (Rewinding, Coloring). If that latest entry is a good bobbin, the scrap
 * cannot be reversed: the bobbin has to be reversed first (GRN tab).
 *   PT         pt_entry        WHERE spool_id = key          order: no, pt_entry_id
 *   REWINDING  rewinding_entry WHERE parent_bobbin_no = key  order: rewinding_id
 *   COLORING   coloring_entry  WHERE parent_bobbin_no = key  order: colouring_id
 * A scrap entry = an entry without a FID.
 *
 * Its SAP transaction: transactions.type = 'SCRAP', comp_batch = key and
 * comp_quantity = the scrap length (cross-check). The entry and its SCRAP row
 * are written in the same DB transaction, so created_at is identical: that row
 * is taken first; otherwise the latest open SCRAP row with the same quantity.
 * No such row -> blocked. Already reverse_status = true -> blocked.
 *   status = false (not posted yet) -> marked reversed, no SAP call
 *   status = true  (551 posted)     -> goods return 552 to SAP (scrap_reversal_sap.js)
 *
 * MES mirror (one DB transaction, SAP last, rollback when SAP fails):
 *   PT         delete the pt_entry row; mat_stock.balance_qty + length;
 *              pending_after_rejection / before_rejection recomputed from the
 *              remaining entries; draw_entry.pt_break_count - 1 when the entry
 *              itself was saved with PT break (not for the automatic break scrap);
 *              flaws no longer reached -> PENDING; is_last cleared (balance > 0);
 *              a completed spool -> is_pt_complete = false, pt_machine_no = 0.
 *   REWINDING  delete the rewinding_entry row; fg_rewind.balance_length + length,
 *              is_rew_done = false; qc_entry / qc_entry_temp is_rew_done = false.
 *   COLORING   delete the coloring_entry row; fg_color.balance_length + length,
 *              is_done = false.
 *   all        SCRAP row reverse_status = true, status = false;
 *              scrap_reverse_log row.
 *
 * Table needed: Schemas/postgresql/scrap_reverse_log.sql
 */

const validationError = (message) => {
    const err = new Error(message);
    err.code = "VALIDATION";
    return err;
};

const num = (v) => (v === undefined || v === null || v === "" ? 0 : Number(v));
const round3 = (v) => Number(Number(v).toFixed(3));
const hasFid = (r) => r.fid !== null && r.fid !== undefined && String(r.fid).trim() !== "";
const LOCK_BUSY = "55P03";
const BUSY = "This spool / bobbin is being changed by another process right now. Try again in a minute.";

const lockedQuery = async (db, sql, params, busyMessage = BUSY) => {
    try {
        return await db.query(sql, params);
    } catch (e) {
        if (e.code === LOCK_BUSY) throw validationError(busyMessage);
        throw e;
    }
};

export const SCRAP_MODULES = ["PT", "REWINDING", "COLORING"];

const normalize = (rawModule, rawKey) => {
    const module = String(rawModule || "").trim().toUpperCase();
    if (!SCRAP_MODULES.includes(module)) {
        throw validationError(`module must be one of ${SCRAP_MODULES.join(", ")}.`);
    }
    const key = rawKey === undefined || rawKey === null ? "" : String(rawKey).trim().toUpperCase();
    if (!key) throw validationError(module === "PT" ? "spool_id is required" : "bobbin_no is required");
    return { module, key };
};

/** Rejection type a PT entry stored (same mapping as ptEntryS). */
const ptRejectionType = (r) => {
    if (r.pt_scrap === true) return "PT_SCRAP";
    if (r.multiple_end === true) return "MULTIPLE_END";
    if (r.scratch === true) return "SCRATCH";
    if (r.ztmd === true) return "ZTMD";
    if (r.doc === true) return "DOC";
    if (r.bal_draw_rejection === true) return "BAL_DRAW_REJ";
    if (r.rejection === true) return r.rejection_reason || "REJECTION";
    return "PT_SCRAP";
};

/* ── per module: the latest entry and the stock / request row ── */

const loadPt = async (db, spoolId, forUpdate) => {
    const stockRes = await lockedQuery(
        db,
        `SELECT batch_id, balance_qty, last_fid, pending_after_rejection
           FROM mat_stock WHERE batch_id = $1 ${forUpdate}`,
        [spoolId]
    );
    if (stockRes.rows.length === 0) throw validationError(`Spool ${spoolId} not found in material stock.`);

    const entries = (
        await db.query(
            `SELECT pt_entry_id AS entry_id, no, fid, bobbin_no, pt_length AS length, pt_scrap, pt_scrap_reason,
                    is_break, rejection, rejection_reason, multiple_end, scratch, ztmd, doc,
                    bal_draw_rejection, created_at
               FROM pt_entry
              WHERE spool_id = $1
              ORDER BY COALESCE(no, 0), pt_entry_id`,
            [spoolId]
        )
    ).rows;
    if (entries.length === 0) throw validationError(`There is no PT entry against spool ${spoolId}.`);

    const last = entries[entries.length - 1];
    // automatic PT-break scrap: saved in the same DB transaction as an earlier entry
    let isAuto = false;
    if (!hasFid(last)) {
        const same = await db.query(
            `SELECT 1 FROM pt_entry
              WHERE spool_id = $1 AND pt_entry_id <> $2
                AND created_at = (SELECT created_at FROM pt_entry WHERE pt_entry_id = $2)
                AND COALESCE(no, 0) <= COALESCE($3::int, 0)
              LIMIT 1`,
            [spoolId, last.entry_id, last.no]
        );
        isAuto = same.rows.length > 0 && last.pt_scrap === true && last.is_break === true;
    }

    return {
        stock: stockRes.rows[0],
        entries,
        last,
        isAuto,
        reason: hasFid(last) ? null : ptRejectionType(last),
        balance: round3(num(stockRes.rows[0].balance_qty)),
        total: null,
    };
};

const loadParent = (cfg) => async (db, bobbinNo, forUpdate) => {
    const reqRes = await lockedQuery(
        db,
        `SELECT ${cfg.reqId} AS req_id, total_length, balance_length, ${cfg.doneCol} AS done
           FROM ${cfg.reqTable} WHERE bobbin_no = $1 ${forUpdate}`,
        [bobbinNo]
    );
    if (reqRes.rows.length === 0) throw validationError(`No ${cfg.label} request found for bobbin ${bobbinNo}.`);
    if (reqRes.rows.length > 1) {
        throw validationError(`Bobbin ${bobbinNo} has ${reqRes.rows.length} ${cfg.label} requests. Please fix the data first.`);
    }
    const req = reqRes.rows[0];

    const entries = (
        await db.query(
            `SELECT ${cfg.entryId} AS entry_id, bobbin_no, fid, fiber_length AS length, is_scrap, remark, created_at
               FROM ${cfg.entryTable}
              WHERE parent_bobbin_no = $1
              ORDER BY ${cfg.entryId}`,
            [bobbinNo]
        )
    ).rows;
    if (entries.length === 0) throw validationError(`There is no ${cfg.label} entry against bobbin ${bobbinNo}.`);

    const last = entries[entries.length - 1];
    const isAuto = String(last.remark || "").toLowerCase().startsWith("auto scrap");
    const balance = round3(req.balance_length !== null ? num(req.balance_length) : num(req.total_length));
    return { req, entries, last, isAuto, reason: last.remark || null, balance, total: round3(num(req.total_length)) };
};

const MODULE_CFG = {
    PT: { label: "PT", keyName: "spool_id", entryTable: "pt_entry", entryId: "pt_entry_id", load: loadPt,
          goodTab: "GRN > Proof Test" },
    REWINDING: { label: "rewinding", keyName: "bobbin_no", entryTable: "rewinding_entry", entryId: "rewinding_id",
                 reqTable: "fg_rewind", reqId: "fg_rewind_id", doneCol: "is_rew_done", goodTab: "GRN > Rewinding" },
    COLORING: { label: "colouring", keyName: "bobbin_no", entryTable: "coloring_entry", entryId: "colouring_id",
                reqTable: "fg_color", reqId: "fg_color_id", doneCol: "is_done", goodTab: "GRN > Coloring" },
};
MODULE_CFG.REWINDING.load = loadParent(MODULE_CFG.REWINDING);
MODULE_CFG.COLORING.load = loadParent(MODULE_CFG.COLORING);

/**
 * Read everything the scrap reversal needs and work out whether it is allowed.
 * Changes nothing.
 */
const analyze = async (db, module, key, lock) => {
    const cfg = MODULE_CFG[module];
    const forUpdate = lock ? "FOR UPDATE NOWAIT" : "";
    const data = await cfg.load(db, key, forUpdate);
    const { last } = data;
    const where = module === "PT" ? `spool ${key}` : `bobbin ${key}`;

    // the latest entry must be a scrap
    if (hasFid(last)) {
        throw validationError(
            `The last entry on ${where} is a good bobbin (${last.bobbin_no || "-"}, FID ${last.fid}), not a scrap. ` +
                `Reverse that bobbin first (Transaction Reversal > ${cfg.goodTab}), then the scrap before it.`
        );
    }

    const length = round3(num(last.length));
    const blockers = [];

    // its SCRAP transaction: comp_batch = key, comp_quantity = length (cross-check);
    // same created_at as the entry first (same DB transaction), then the latest one
    const txnRes = await lockedQuery(
        db,
        `SELECT t.transaction_id, t.status, t.reverse_status, t.processing, t.comp_quantity, t.conf_qty,
                t.comp_material_code, t.comp_batch, t.plant, t.s_location, t.uom, t.created_at,
                (t.created_at = (SELECT created_at FROM ${cfg.entryTable} WHERE ${cfg.entryId} = $3)) AS same_time
           FROM transactions t
          WHERE t."type" = 'SCRAP'
            AND t.comp_batch = $1
            AND ROUND(t.comp_quantity::numeric, 3) = ROUND($2::numeric, 3)
          ORDER BY same_time DESC NULLS LAST, t.transaction_id DESC
          ${forUpdate}`,
        [key, length, last.entry_id],
        "This scrap is being posted to SAP right now. Try again in a minute."
    );
    const open = txnRes.rows.filter((r) => r.reverse_status !== true);
    const txn = open.find((r) => r.same_time === true) || open[0] || null;

    if (!txn) {
        if (txnRes.rows.some((r) => r.same_time === true)) {
            blockers.push(
                `The SCRAP transaction of this entry is already reversed (transaction ` +
                    `${txnRes.rows.find((r) => r.same_time === true).transaction_id}), but the scrap entry still exists. ` +
                    `Please check the data.`
            );
        } else {
            const sameTimeRes = await db.query(
                `SELECT transaction_id, comp_quantity FROM transactions
                  WHERE "type" = 'SCRAP' AND comp_batch = $1
                    AND created_at = (SELECT created_at FROM ${cfg.entryTable} WHERE ${cfg.entryId} = $2)`,
                [key, last.entry_id]
            );
            if (sameTimeRes.rows.length > 0) {
                blockers.push(
                    `Quantity mismatch: the scrap entry is ${length} km but its SCRAP transaction is ` +
                        `${sameTimeRes.rows.map((r) => `${num(r.comp_quantity)} km`).join(", ")}. Please check the data.`
                );
            } else {
                blockers.push(
                    `No SCRAP transaction found for this scrap (comp_batch ${key}, quantity ${length} km). ` +
                        `It cannot be reversed here.`
                );
            }
        }
    } else if (txn.processing === true) {
        blockers.push("This scrap is being posted to SAP right now. Try again in a minute.");
    }

    // the balance must not go above the total
    const newBalance = round3(data.balance + length);
    if (data.total !== null && data.total !== undefined && newBalance > data.total) {
        blockers.push(
            `Balance after reversal (${newBalance} km) would exceed the total length (${data.total} km). ` +
                `Please check the data.`
        );
    }

    const sapPosted = txn ? txn.status === true : false;
    const originalDoc = txn && sapPosted ? await findOriginalMaterialDocument(txn.transaction_id, db) : null;

    // PT: spool state
    let spoolComplete = false;
    if (module === "PT") {
        const allocRes = await db.query(
            `SELECT is_pt_complete FROM pt_allocation WHERE spool_id = $1 ORDER BY pt_allocation_id DESC LIMIT 1`,
            [key]
        );
        spoolComplete = allocRes.rows[0]?.is_pt_complete === true;
    }

    return {
        module,
        key,
        entry_id: last.entry_id,
        entry_no: module === "PT" ? last.no ?? null : null,
        scrap_length: length,
        is_auto: data.isAuto,
        reason: data.reason,
        is_break: module === "PT" ? last.is_break === true : false,
        entry_created_at: last.created_at,
        current_balance: data.balance,
        new_balance: newBalance,
        total_length: data.total,
        was_done: module === "PT" ? null : data.req.done === true,
        spool_complete: spoolComplete,
        transaction_id: txn?.transaction_id ?? null,
        matched_by: txn ? (txn.same_time === true ? "SAME_SAVE" : "QUANTITY") : null,
        sap_posted: sapPosted,
        original_material_document: originalDoc,
        material: txn?.comp_material_code ?? null,
        _txn: txn,
        _req: data.req || null,
        _entries: data.entries,
        blockers,
        can_reverse: blockers.length === 0,
    };
};

const toPreview = (a) => {
    const { _txn, _req, _entries, ...rest } = a;
    return { success: true, ...rest };
};

/** Preview: the latest scrap of the spool / bobbin and whether it can be reversed. Changes nothing. */
export const previewScrapReversal = async (rawModule, rawKey) => {
    const { module, key } = normalize(rawModule, rawKey);
    return toPreview(await analyze(pool, module, key, false));
};

/* ── PT: what the remaining entries say about rejection marks ── */
const ptMarksAfterRemoval = (entries, removedId) => {
    const remaining = entries.filter((r) => r.entry_id !== removedId);
    let lastFidIdx = -1;
    remaining.forEach((r, i) => {
        if (hasFid(r)) lastFidIdx = i;
    });
    const after = remaining.slice(lastFidIdx + 1).filter((r) => !hasFid(r));
    return {
        lastFidEntryId: lastFidIdx >= 0 ? remaining[lastFidIdx].entry_id : null,
        pending: after.length > 0 ? ptRejectionType(after[after.length - 1]) : null,
        hasRejectionAfterLastFid: after.length > 0,
    };
};

/** Same rule the PT entry uses to auto-mark flaws MISSED after `done` km. */
const FLAW_REACHED = `($2::numeric > (pos1::numeric + 2.1) OR $2::numeric >= pos2::numeric)`;

/**
 * Reverse the latest scrap entry of a spool (PT) or parent bobbin (Rewinding / Coloring).
 * @param {string} rawModule   PT | REWINDING | COLORING
 * @param {string} rawKey      spool_id (PT) or parent bobbin_no
 * @param {number} [expectedEntryId] entry id the user confirmed (from the preview)
 * @param {string} reversedBy  emp_id from the MES JWT
 */
export const reverseScrapEntry = async (rawModule, rawKey, expectedEntryId, reversedBy) => {
    const { module, key } = normalize(rawModule, rawKey);
    const cfg = MODULE_CFG[module];
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const a = await analyze(client, module, key, true);
        if (a.blockers.length > 0) throw validationError(a.blockers.join(" "));
        if (expectedEntryId !== undefined && expectedEntryId !== null && expectedEntryId !== "" &&
            Number(expectedEntryId) !== Number(a.entry_id)) {
            throw validationError("The entries changed after you checked. Please check the scrap again.");
        }

        // ── MES mirror ──
        await client.query(`DELETE FROM ${cfg.entryTable} WHERE ${cfg.entryId} = $1`, [a.entry_id]);

        let balanceAfter;
        if (module === "PT") {
            const marks = ptMarksAfterRemoval(a._entries, a.entry_id);
            const stockRes = await client.query(
                `UPDATE mat_stock
                    SET balance_qty = COALESCE(balance_qty, 0) + $2,
                        pending_after_rejection = $3
                  WHERE batch_id = $1
              RETURNING balance_qty`,
                [key, a.scrap_length, marks.pending]
            );
            balanceAfter = Number(stockRes.rows[0]?.balance_qty);

            // before_rejection on the last bobbin = the first rejection after it;
            // none left after it -> cleared
            if (marks.lastFidEntryId && !marks.hasRejectionAfterLastFid) {
                await client.query(`UPDATE pt_entry SET before_rejection = NULL WHERE pt_entry_id = $1`, [
                    marks.lastFidEntryId,
                ]);
            }

            // PT break counted once per save, on the entry itself (not its auto scrap)
            if (a.is_break && !a.is_auto) {
                await client.query(
                    `UPDATE draw_entry SET pt_break_count = GREATEST(COALESCE(pt_break_count, 0) - 1, 0)
                      WHERE spool_id = $1`,
                    [key]
                );
            }

            // flaws no longer reached by the remaining entries -> PENDING
            const doneRes = await client.query(
                `SELECT COALESCE(SUM(pt_length::numeric), 0) AS total_done FROM pt_entry WHERE spool_id = $1`,
                [key]
            );
            const newDone = Number(doneRes.rows[0].total_done) || 0;
            await client.query(
                `UPDATE pt_flaw_details SET status = 'PENDING', is_done = FALSE
                  WHERE spool_id = $1 AND status = 'MISSED' AND NOT ${FLAW_REACHED}`,
                [key, newDone]
            );
            await client.query(
                `UPDATE pt_flaw_details SET status = 'PENDING', is_done = FALSE
                  WHERE spool_id = $1 AND status = 'BOOKED' AND pos1::numeric >= $2::numeric`,
                [key, newDone]
            );

            if (balanceAfter > 0) {
                await client.query(`UPDATE pt_entry SET is_last = FALSE WHERE spool_id = $1 AND is_last = TRUE`, [key]);
            }
            if (a.spool_complete) {
                await client.query(
                    `UPDATE pt_allocation SET is_pt_complete = FALSE, pt_machine_no = 0 WHERE spool_id = $1`,
                    [key]
                );
            }
        } else {
            const reqRes = await client.query(
                `UPDATE ${cfg.reqTable}
                    SET balance_length = $2,
                        ${cfg.doneCol} = false
                  WHERE ${cfg.reqId} = $1
              RETURNING balance_length`,
                [a._req.req_id, a.new_balance]
            );
            balanceAfter = Number(reqRes.rows[0]?.balance_length);
            if (module === "REWINDING") {
                await client.query(`UPDATE qc_entry SET is_rew_done = false WHERE bobbin_no = $1`, [key]);
                await client.query(`UPDATE qc_entry_temp SET is_rew_done = false WHERE bobbin_no = $1`, [key]);
            }
        }

        // SCRAP row out of the queue for good
        await client.query(
            `UPDATE transactions SET reverse_status = true, status = false WHERE transaction_id = $1`,
            [a.transaction_id]
        );

        // log BEFORE SAP (anything that can fail runs before SAP is called)
        const logRes = await client.query(
            `INSERT INTO scrap_reverse_log
                (module, batch_key, entry_id, entry_no, scrap_length, is_auto, reason,
                 balance_before, balance_after, transaction_id, matched_by, sap_posted,
                 original_material_document, reversed_by, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, CURRENT_TIMESTAMP)
          RETURNING id`,
            [
                module, key, a.entry_id, a.entry_no, a.scrap_length, a.is_auto, a.reason,
                a.current_balance, balanceAfter, a.transaction_id, a.matched_by, a.sap_posted,
                a.original_material_document, reversedBy ?? null,
            ]
        );
        const logId = logRes.rows[0].id;

        // ── SAP last ──
        let sapResult;
        if (a.sap_posted) {
            sapResult = await reverseScrapInSAP(a._txn, {
                operation: `${module}_SCRAP_REVERSAL_GOODS_RETURN`,
                referenceType: module === "PT" ? "SPOOL" : "BOBBIN",
                referenceId: key,
                db: client,
            });
        } else {
            sapResult = {
                success: true,
                skipped: true,
                message: "Scrap was not posted to SAP yet. SAP reversal skipped.",
            };
        }

        // After SAP succeeded nothing may abort the MES transaction: store the
        // reply inside a SAVEPOINT (a failure there only undoes that step).
        if (sapResult?.sap_response) {
            await client.query("SAVEPOINT store_sap_reply");
            try {
                await client.query(
                    `UPDATE scrap_reverse_log SET sap_response = $2, reversal_material_document = $3 WHERE id = $1`,
                    [logId, JSON.stringify(sapResult.sap_response), sapResult.material_document ?? null]
                );
                await client.query("RELEASE SAVEPOINT store_sap_reply");
            } catch (logErr) {
                await client.query("ROLLBACK TO SAVEPOINT store_sap_reply");
                console.error("[Scrap Reversal] could not store SAP reply (reversal kept):", logErr.message);
            }
        }

        await client.query("COMMIT");

        return {
            success: true,
            message: `${module === "PT" ? "PT" : module === "REWINDING" ? "Rewinding" : "Colouring"} scrap reversed successfully`,
            module,
            key,
            scrap_length: a.scrap_length,
            balance_after: balanceAfter,
            transaction_id: a.transaction_id,
            sap: {
                success: sapResult.success,
                skipped: sapResult.skipped === true,
                message: sapResult.message,
                material_document: sapResult.material_document ?? null,
            },
        };
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
};

export default reverseScrapEntry;
