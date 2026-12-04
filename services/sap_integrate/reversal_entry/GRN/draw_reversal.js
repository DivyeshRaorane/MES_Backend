import axios from "axios";
import pool from "../../../../db/postgres.js";
import { sapAuthHeader, clearSapToken } from "../../auth/sap_auth.service.js";
import { logSapCall } from "../../sap_log.service.js";

/**
 * Draw (spool) reversal: the exact mirror of drawEntryS
 * (services/draw_entry/draw_entry.service.js).
 *
 * RULE: only the LATEST spool of a preform can be reversed
 * (mat_stock.last_fid = spool_fid and no later draw_entry for the preform).
 * Draw entry builds every spool from the previous one (FID letter from
 * p_count, start_length from the previous end_length, preform balance runs
 * down spool by spool), so undoing only the latest spool keeps all of that
 * consistent: no re-chaining, no duplicate / empty FIDs.
 *
 * Case (how drawEntryS ended this spool), read from the current state:
 *   A NORMAL         preform still on a tower, spool not last
 *   B NATURAL_END    is_last = true (balance <= 0), preform_draw = false
 *   C PREFORM_END    preform_draw = true (balance forced to 0, tower freed)
 *   D PREFORM_REMOVE tower_no = 0, preform_draw = false (preform removed)
 *
 * Mirror steps (one MES transaction):
 *   draw entry                                   reversal
 *   ------------------------------------------   ----------------------------------------------
 *   preform stock: balance = before - drawn,     balance = current + drawn
 *     p_count + 1, last_fid = spool FID            (+ balance_weight in case C, where it was
 *                                                   forced to 0), p_count - 1,
 *                                                   last_fid = previous spool FID or preform_id
 *   insert draw_entry                            delete draw_entry
 *   insert draw_flaw_details / pt_flaw_details   delete them (FK to draw_entry)
 *   insert spool mat_stock row                   delete it
 *   case C: preform_draw = true, tower freed     preform -> "removed" state (preform_draw =
 *                                                   false, tower_no = 0, handle_join.is_allocate
 *                                                   = false) so it can be re-allocated; the tower
 *                                                   is not touched (it may hold another preform)
 *   insert FG transactions row                   reverse_status = true, status = false
 *   (SAP post) order_conf + order_hdr.gr_qty     cancelling_flag = true, gr_qty - confirmed_qty
 *                                                draw_reverse_log row
 *
 * SAP goes LAST: every MES change above is made first (not committed), then
 * the SAP confirmation is cancelled (only when the FG row was posted), then
 * COMMIT. If SAP fails, the whole MES transaction rolls back: nothing changes.
 *
 * Locks are NOWAIT: a draw entry on the same preform, a second reversal, or
 * the scheduler posting the spool's FG row -> "try again" error immediately.
 * (The scheduler itself skips rows a reversal holds.)
 *
 * Table needed: Schemas/postgresql/draw_reverse_log.sql (incl. its ALTERs).
 */

export const CASES = {
    A: "NORMAL",
    B: "NATURAL_END",
    C: "PREFORM_END",
    D: "PREFORM_REMOVE",
};

const validationError = (message) => {
    const err = new Error(message);
    err.code = "VALIDATION";
    return err;
};

export const normalizeSpoolId = (v) => {
    const spoolId = v === undefined || v === null ? "" : String(v).trim().toUpperCase();
    if (!spoolId) throw validationError("spool_id is required");
    return spoolId;
};

const num = (v) => (v === undefined || v === null || v === "" ? 0 : Number(v));
const round3 = (v) => Number(Number(v).toFixed(3));

const LOCK_BUSY = "55P03";

/** Run a locking query; a NOWAIT conflict becomes a friendly validation error. */
const lockedQuery = async (client, sql, params, busyMessage) => {
    try {
        return await client.query(sql, params);
    } catch (e) {
        if (e.code === LOCK_BUSY) throw validationError(busyMessage);
        throw e;
    }
};

/**
 * Read everything the reversal needs and work out whether it is allowed.
 * Does not change anything.
 *
 * @param {object}  db     pg client (inside BEGIN when lock = true) or pool
 * @param {string}  spoolId
 * @param {boolean} lock   take NOWAIT row locks (reversal) or not (preview)
 * @returns {Promise<{ blockers: string[], ... }>}
 */
const analyzeSpool = async (db, spoolId, lock) => {
    const forUpdate = lock ? "FOR UPDATE NOWAIT" : "";
    const busy = "This spool / preform is being used by another process right now. Try again in a minute.";

    // V1 draw entry
    const drawRes = await lockedQuery(
        db,
        `SELECT spool_id, spool_fid, preform_id, tower_no, spool_no, is_last,
                drawn_length, drawn_weight, balance_weight
           FROM draw_entry
          WHERE spool_id = $1
          ${forUpdate}`,
        [spoolId],
        busy
    );
    if (drawRes.rows.length === 0) {
        throw validationError("There is no draw entry against this batch (spool_id).");
    }
    const draw = drawRes.rows[0];
    const preformId = draw.preform_id;
    const blockers = [];

    // V2 preform stock (locked: no draw entry on this preform meanwhile)
    const stockRes = await lockedQuery(
        db,
        `SELECT batch_id, balance_qty, p_count, last_fid
           FROM mat_stock
          WHERE batch_id = $1
          ${forUpdate}`,
        [preformId],
        busy
    );
    const stock = stockRes.rows[0] || null;
    if (!stock) blockers.push(`Preform stock (mat_stock) not found for preform ${preformId}.`);

    // V3 latest spool of the preform
    const laterRes = await db.query(
        `SELECT spool_id, spool_fid
           FROM draw_entry
          WHERE preform_id = $1
            AND spool_id <> $2
            AND CASE
                  -- normal: compare spool_no; older rows without spool_no: compare created_at
                  WHEN spool_no IS NOT NULL AND $3::int IS NOT NULL THEN spool_no > $3::int
                  ELSE created_at > (SELECT created_at FROM draw_entry WHERE spool_id = $2)
                END
          ORDER BY spool_no DESC NULLS LAST, created_at DESC`,
        [preformId, spoolId, draw.spool_no]
    );
    if (laterRes.rows.length > 0) {
        const names = laterRes.rows.map((r) => `${r.spool_id} (${r.spool_fid})`).join(", ");
        blockers.push(
            `This is not the latest spool of preform ${preformId}. Reverse the later spool(s) first: ${names}.`
        );
    } else if (stock && String(stock.last_fid || "") !== String(draw.spool_fid || "")) {
        blockers.push(
            `Preform stock is not at this spool (last FID ${stock.last_fid}, spool FID ${draw.spool_fid}). ` +
                `Only the latest spool can be reversed.`
        );
    }

    // V4 spool must not have gone into PT
    const ptRes = await db.query(
        `SELECT
            EXISTS (SELECT 1 FROM bobbin_entries WHERE spool_id = $1) AS has_bobbin,
            EXISTS (SELECT 1 FROM pt_allocation  WHERE spool_id = $1) AS has_pt_alloc,
            EXISTS (SELECT 1 FROM pt_entry       WHERE spool_id = $1) AS has_pt_entry`,
        [spoolId]
    );
    const pt = ptRes.rows[0];
    if (pt.has_bobbin || pt.has_pt_entry) {
        blockers.push("PT entry already done against this spool_id. We cannot process the reversal.");
    } else if (pt.has_pt_alloc) {
        blockers.push("This spool_id is already PT allocated. We cannot process the reversal.");
    }

    // V5 FG transaction rows (locked: the scheduler skips them meanwhile)
    const fgRes = await lockedQuery(
        db,
        `SELECT transaction_id, status, reverse_status
           FROM transactions
          WHERE fg_batch = $1
            AND "type" = 'FG'
          ORDER BY transaction_id DESC
          ${forUpdate}`,
        [spoolId],
        "This spool is being posted to SAP right now. Try again in a minute."
    );
    const fgRows = fgRes.rows;
    const sapPosted = fgRows.some((r) => r.status === true && r.reverse_status !== true);

    // V6 confirmation for the SAP cancel
    let conf = null;
    if (sapPosted) {
        const confRes = await db.query(
            `SELECT order_conf_id, order_no, confrmation_no, confirmation_counter, confirmed_qty
               FROM order_conf
              WHERE fg_batch = $1
                AND COALESCE(cancelling_flag, false) = false
              ORDER BY order_conf_id DESC
              LIMIT 1`,
            [spoolId]
        );
        conf = confRes.rows[0] || null;
        if (!conf || conf.confrmation_no == null || conf.confirmation_counter == null) {
            blockers.push(
                "FG transaction is posted to SAP but no confirmation (order_conf) was found for this spool."
            );
        }
    }

    // Case
    const allocRes = await db.query(
        `SELECT tower_no, preform_draw
           FROM preform_allocation
          WHERE preform_id = $1
          ORDER BY allocation_id DESC
          LIMIT 1`,
        [preformId]
    );
    const alloc = allocRes.rows[0] || null;
    let reversalCase = CASES.A;
    if (alloc?.preform_draw === true) reversalCase = CASES.C;
    else if (draw.is_last === true) reversalCase = CASES.B;
    else if (alloc && String(alloc.tower_no).trim() === "0") reversalCase = CASES.D;

    // Weight to give back to the preform (delta on the current balance, so
    // stock added in between via Increase Stock is kept).
    const drawnWeight = num(draw.drawn_weight);
    const balanceWeight = num(draw.balance_weight);
    const restoreQty = round3(
        reversalCase === CASES.C ? drawnWeight + balanceWeight : drawnWeight
    );
    const currentBalance = stock ? num(stock.balance_qty) : null;

    // Previous spool -> new last_fid (preform_id when none is left, as preform acceptance sets it)
    const prevRes = await db.query(
        `SELECT spool_id, spool_fid
           FROM draw_entry
          WHERE preform_id = $1
            AND spool_id <> $2
          ORDER BY spool_no DESC NULLS LAST, created_at DESC
          LIMIT 1`,
        [preformId, spoolId]
    );
    const newLastFid = prevRes.rows[0]?.spool_fid || preformId;

    return {
        spool_id: spoolId,
        spool_fid: draw.spool_fid,
        preform_id: preformId,
        tower_no: draw.tower_no,
        spool_no: draw.spool_no,
        is_last: draw.is_last === true,
        drawn_length: num(draw.drawn_length),
        drawn_weight: drawnWeight,
        balance_weight: balanceWeight,
        reversal_case: reversalCase,
        restore_qty: restoreQty,
        current_preform_balance: currentBalance,
        new_preform_balance: currentBalance === null ? null : round3(currentBalance + restoreQty),
        new_p_count: stock ? Math.max(num(stock.p_count) - 1, 0) : null,
        new_last_fid: newLastFid,
        sap_posted: sapPosted,
        fg_transaction_ids: fgRows.map((r) => r.transaction_id),
        conf,
        blockers,
        can_reverse: blockers.length === 0,
    };
};

/** Public shape of the analysis (no internal rows). */
const toPreview = (a) => {
    const { conf, fg_transaction_ids, ...rest } = a;
    return { ...rest, order_no: conf?.order_no ?? null };
};

/**
 * Preview: what a reversal of this spool would do, and whether it is allowed.
 * Changes nothing and takes no locks.
 */
export const previewDrawReversal = async (rawSpoolId) => {
    const spoolId = normalizeSpoolId(rawSpoolId);
    const analysis = await analyzeSpool(pool, spoolId, false);
    return { success: true, ...toPreview(analysis) };
};

/**
 * Reverse the draw entry of the latest spool of a preform.
 * @param {string} rawSpoolId
 * @param {string} reversedBy  emp_id from the MES JWT
 */
export const reverseDrawEntry = async (rawSpoolId, reversedBy) => {
    const spoolId = normalizeSpoolId(rawSpoolId);
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const a = await analyzeSpool(client, spoolId, true);
        if (a.blockers.length > 0) throw validationError(a.blockers.join(" "));

        const preformId = a.preform_id;

        // ── MES mirror of drawEntryS ──

        // child rows first (FK to draw_entry), then the spool
        await client.query(`DELETE FROM draw_flaw_details WHERE spool_id = $1`, [spoolId]);
        await client.query(`DELETE FROM pt_flaw_details WHERE spool_id = $1`, [spoolId]);
        await client.query(`DELETE FROM draw_entry WHERE spool_id = $1`, [spoolId]);

        // spool stock row
        await client.query(`DELETE FROM mat_stock WHERE batch_id = $1`, [spoolId]);

        // preform stock
        const stockRes = await client.query(
            `UPDATE mat_stock
                SET balance_qty = COALESCE(balance_qty, 0) + $2,
                    p_count = GREATEST(COALESCE(p_count, 0) - 1, 0),
                    last_fid = $3,
                    updated_at = CURRENT_TIMESTAMP
              WHERE batch_id = $1
          RETURNING balance_qty, p_count, last_fid`,
            [preformId, a.restore_qty, a.new_last_fid]
        );

        // case C: preform ended -> back to the "removed" state (re-allocatable)
        if (a.reversal_case === CASES.C) {
            await client.query(
                `UPDATE preform_allocation
                    SET preform_draw = false,
                        tower_no = '0'
                  WHERE preform_id = $1`,
                [preformId]
            );
            await client.query(
                `UPDATE handle_join SET is_allocate = false WHERE preform_id = $1`,
                [preformId]
            );
        }

        // FG transaction rows: out of the scheduler queue for good
        await client.query(
            `UPDATE transactions
                SET reverse_status = true,
                    status = false
              WHERE fg_batch = $1
                AND "type" = 'FG'`,
            [spoolId]
        );

        // SAP-side records of a posted confirmation
        if (a.sap_posted && a.conf) {
            await client.query(
                `UPDATE order_conf SET cancelling_flag = true WHERE order_conf_id = $1`,
                [a.conf.order_conf_id]
            );
            if (a.conf.order_no) {
                await client.query(
                    `UPDATE order_hdr
                        SET gr_qty = COALESCE(gr_qty, 0) - $2,
                            updated_at = now()
                      WHERE order_no = $1`,
                    [a.conf.order_no, num(a.conf.confirmed_qty)]
                );
            }
        }

        // log BEFORE SAP: every statement that can fail (missing column, constraint ...)
        // must run before SAP is called, so a failure here rolls back with SAP untouched.
        const logRes = await client.query(
            `INSERT INTO draw_reverse_log
                (spool_id, preform_id, drawn_weight, drawn_length, is_last, reversed_by,
                 spool_fid, reversal_case, restored_qty, sap_posted, order_no, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CURRENT_TIMESTAMP)
          RETURNING id`,
            [
                spoolId,
                preformId,
                a.drawn_weight,
                a.drawn_length,
                a.is_last,
                reversedBy ?? null,
                a.spool_fid,
                a.reversal_case,
                a.restore_qty,
                a.sap_posted,
                a.conf?.order_no ?? null,
            ]
        );
        const logId = logRes.rows[0].id;

        // ── SAP last: cancel the confirmation (only when it was posted) ──
        let sapResult;
        if (a.sap_posted) {
            sapResult = await cancelConfirmationInSAP(spoolId, a.conf);
        } else {
            sapResult = {
                success: true,
                skipped: true,
                message: "FG transaction was not posted to SAP. SAP reversal skipped.",
            };
        }

        // After SAP succeeded nothing may abort the MES transaction. Storing the reply
        // runs inside a SAVEPOINT: if it fails, only that step is undone and COMMIT
        // still runs. (Only a lost DB connection at COMMIT itself can still leave SAP
        // cancelled while MES is not; logSapCall, on its own connection, has already
        // recorded the SAP success for SPOOL <spool_id> for that case.)
        if (sapResult?.sap_response) {
            await client.query("SAVEPOINT store_sap_reply");
            try {
                await client.query(
                    `UPDATE draw_reverse_log SET sap_response = $2 WHERE id = $1`,
                    [logId, JSON.stringify(sapResult.sap_response)]
                );
                await client.query("RELEASE SAVEPOINT store_sap_reply");
            } catch (logErr) {
                await client.query("ROLLBACK TO SAVEPOINT store_sap_reply");
                console.error("[Draw Reversal] could not store SAP reply (reversal kept):", logErr.message);
            }
        }

        await client.query("COMMIT");

        const stockRow = stockRes.rows[0];
        return {
            success: true,
            message: "Draw entry reversed successfully",
            spool_id: spoolId,
            spool_fid: a.spool_fid,
            preform_id: preformId,
            reversal_case: a.reversal_case,
            restored_qty: a.restore_qty,
            preform_balance_qty: stockRow ? Number(stockRow.balance_qty) : null,
            preform_p_count: stockRow ? Number(stockRow.p_count) : null,
            preform_last_fid: stockRow ? stockRow.last_fid : null,
            sap: sapResult,
        };
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
};

/* ═══════════════════════════════════════════════════════════════════════
   SAP side: cancel the FG production-order confirmation of a spool
   ═══════════════════════════════════════════════════════════════════════

 * POST SAP_BASE_URL + "production-order-confirmation-cancel" with
 *   { "ConfirmationCount": "<counter, 8 digits>", "ConfirmationGroup": "<conf no, 10 digits>" }
 * using the SAP bearer token (one re-login and retry on a 401).
 *
 * Success: Data.IsReversed === true for the same ConfirmationGroup /
 * ConfirmationCount that was sent (see isCancelConfirmed). Anything else,
 * including an HTTP error, is a failure and the MES transaction rolls back.
 *
 * The endpoint name can be overridden with SAP_PRODUCTION_ORDER_CONFIRMATION_CANCEL_ENDPOINT.
 */

const CANCEL_ENDPOINT = () =>
    process.env.SAP_PRODUCTION_ORDER_CONFIRMATION_CANCEL_ENDPOINT ||
    "production-order-confirmation-cancel";

const SAP_TIMEOUT_MS = Number(process.env.SAP_REQUEST_TIMEOUT_MS) || 30000;

const buildSapUrl = (endpoint) => {
    const base = (process.env.SAP_BASE_URL || "").replace(/\/+$/, "");
    return `${base}/${String(endpoint).replace(/^\/+/, "")}`;
};

const postWithAuth = async (url, payload) => {
    const send = async (forceRefresh) =>
        axios({
            method: "POST",
            url,
            data: payload,
            timeout: SAP_TIMEOUT_MS,
            headers: {
                "Content-Type": "application/json",
                ...(await sapAuthHeader(forceRefresh)),
            },
        });

    try {
        const response = await send(false);
        return { data: response.data ?? {}, httpStatus: response.status };
    } catch (error) {
        if (error.response?.status === 401) {
            clearSapToken();
            const response = await send(true);
            return { data: response.data ?? {}, httpStatus: response.status };
        }
        throw error;
    }
};

// SAP expects zero-padded strings: counter 9 -> "00000009", conf no 2216 -> "0000002216".
const padNum = (v, len) => String(v).replace(/\D/g, "").padStart(len, "0");

/**
 * Did SAP really cancel THIS confirmation?
 * Success reply (API_PROD_ORDER_CONFIRMATION_2_SRV):
 *   { Message: "Production Order Confirmation Cancelled successfully", StatusCode: 200,
 *     Data: { ConfirmationGroup: "2216", ConfirmationCount: "9", IsReversed: true, ... } }
 * The reply has no Status field: success = Data.IsReversed === true for the
 * same ConfirmationGroup / ConfirmationCount that was sent. Anything else is a failure.
 */
const isCancelConfirmed = (resp, payload) => {
    const d = resp?.Data;
    if (!d || d.IsReversed !== true) return false;
    const same = (a, b) => String(a ?? "").replace(/^0+/, "") === String(b ?? "").replace(/^0+/, "");
    return (
        same(d.ConfirmationGroup, payload.ConfirmationGroup) &&
        same(d.ConfirmationCount, payload.ConfirmationCount)
    );
};

const readSapMessage = (resp) =>
    resp?.Data?.Message ||
    resp?.Message ||
    resp?.MESSAGE ||
    resp?.message ||
    resp?.error?.message?.value; // OData error body

/**
 * Cancel a batch's SAP production-order confirmation (shared by the draw and
 * PT reversals).
 * @param {string} batchId  spool_id (draw) or bobbin_no (PT)
 * @param {{confrmation_no, confirmation_counter}} conf  order_conf row
 * @param {{operation?: string, referenceType?: string}} [opts]  sap log labels
 */
export const cancelConfirmationInSAP = async (
    batchId,
    conf,
    { operation = "DRAW_REVERSAL_CANCEL_CONFIRMATION", referenceType = "SPOOL" } = {}
) => {
    const spoolId = batchId; // name kept for the log fields below
    const payload = {
        ConfirmationCount: padNum(conf.confirmation_counter, 8),
        ConfirmationGroup: padNum(conf.confrmation_no, 10),
    };

    const endpoint = CANCEL_ENDPOINT();
    const url = buildSapUrl(endpoint);
    const startedAt = Date.now();
    console.log(`[${operation}] POST URL:`, url, payload);

    let result;
    try {
        result = await postWithAuth(url, payload);
    } catch (httpError) {
        const upstream = httpError.response?.data;
        const msg = readSapMessage(upstream) || httpError.message;
        await logSapCall({
            operation,
            status: "FAILED",
            sap_endpoint: endpoint,
            sap_url: url,
            http_status_code: httpError.response?.status,
            message: msg,
            reference_type: referenceType,
            reference_id: spoolId,
            request_payload: payload,
            response_payload: upstream,
            error_detail: httpError.stack,
            duration_ms: Date.now() - startedAt,
        });
        const err = new Error(`SAP confirmation cancel failed: ${msg}`);
        err.code = "SAP_ERROR";
        err.sap_response = upstream;
        throw err;
    }

    const sapResponse = result.data;
    const sapMessage = readSapMessage(sapResponse);
    const failed = !isCancelConfirmed(sapResponse, payload);

    await logSapCall({
        operation,
        status: failed ? "FAILED" : "SUCCESS",
        sap_endpoint: endpoint,
        sap_url: url,
        http_status_code: result.httpStatus,
        message: sapMessage,
        reference_type: referenceType,
        reference_id: spoolId,
        request_payload: payload,
        response_payload: sapResponse,
        duration_ms: Date.now() - startedAt,
    });

    if (failed) {
        const err = new Error(`SAP confirmation cancel failed: ${sapMessage || "unknown error"}`);
        err.code = "SAP_ERROR";
        err.sap_response = sapResponse;
        throw err;
    }

    return {
        success: true,
        skipped: false,
        batch_id: spoolId,
        message: sapMessage || "SAP confirmation cancelled",
        payload,
        sap_response: sapResponse,
    };
};

export default reverseDrawEntry;
