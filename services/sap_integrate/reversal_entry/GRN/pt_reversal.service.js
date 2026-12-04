import pool from "../../../../db/postgres.js";
import { cancelConfirmationInSAP } from "./draw_reversal.js";

/**
 * PT (proof test) reversal: the exact mirror of ptEntryS
 * (services/pt_entry/pt_entry.service.js) for a GOOD entry (one with a FID,
 * i.e. one that created a bobbin).
 *
 * RULE: only the LATEST bobbin of a spool can be reversed: its FID must be
 * mat_stock.last_fid and no later bobbin may exist (order = pt_entry.no, the
 * running entry number of the spool).
 *
 * SCRAP FIRST: a scrap / rejection entry after the bobbin (manual, or its own
 * automatic PT-break scrap) blocks the reversal while its SCRAP transaction
 * (transactions.type = 'SCRAP', comp_batch = spool_id, at/after the bobbin's
 * FG row) is not reverse_status = true: "reverse the scrap first". Once every
 * such SCRAP transaction is reversed, the bobbin can be reversed.
 * Only an OLD auto PT-break scrap (made before auto scraps were posted to SAP,
 * so it has no SCRAP transaction at all) is still removed with its bobbin.
 * The PT screen builds the next FID letter from p_count and every entry's
 * start_length from the entries before it, so undoing only the latest bobbin
 * keeps all of that consistent (no re-chaining, no duplicate FIDs).
 *
 * The bobbin must not be used anywhere downstream: any row for it in a table
 * with a bobbin_no column (QC, PV, D2, H2, QC out, rewinding, coloring,
 * packing, tray, TC, QA tests ...), any downstream flag on bobbin_entries, or
 * any transactions row with comp_batch = bobbin (LTL / MTM) blocks it.
 * A posted UD1 blocks it too (reverse the UD first); an unposted UD1 is
 * marked reversed.
 *
 * Mirror steps (one MES transaction):
 *   PT entry                                     reversal
 *   ------------------------------------------   ----------------------------------------------
 *   spool stock: balance - pt_length,            balance + pt_length (+ auto scrap length),
 *     p_count + 1, last_fid = FID                  p_count - 1, last_fid = previous FID or the
 *                                                  spool_fid (what draw entry stores)
 *   insert pt_entry + bobbin_entries             delete both
 *   PT break: auto 0.180 km scrap row,           delete the auto scrap row,
 *     draw_entry.pt_break_count + 1                pt_break_count - 1
 *   consume pending_after_rejection              restore it (= the bobbin's after_rejection;
 *     (after_rejection on this entry)              also undoes the auto scrap's PT_SCRAP mark)
 *   flaws MISSED / BOOKED by this entry          flaws not reached by the remaining entries
 *                                                  go back to PENDING
 *   is_last / full_check when balance <= 0       is_last cleared (balance is > 0 again)
 *   is_sample on this bobbin                     moves to the previous bobbin (business rule)
 *   (spool complete) is_pt_complete = true,      only if complete: is_pt_complete = false,
 *     PT machine freed                             pt_machine_no = 0 (deallocated, re-allocatable);
 *                                                  a running spool is not touched
 *   insert FG transactions row                   reverse_status = true, status = false
 *   (SAP post) order_conf + order_hdr.gr_qty     cancelling_flag = true, gr_qty - confirmed_qty
 *                                                pt_reverse_log row
 *
 * SAP goes LAST: every MES change (and the log row) is made first, then the
 * confirmation is cancelled (only when the FG row was posted), then COMMIT.
 * If SAP fails, the whole MES transaction rolls back: nothing changes.
 *
 * Table needed: Schemas/postgresql/pt_reverse_log.sql (incl. its ALTERs).
 */

const validationError = (message) => {
    const err = new Error(message);
    err.code = "VALIDATION";
    return err;
};

export const normalizeBobbinNo = (v) => {
    const bobbinNo = v === undefined || v === null ? "" : String(v).trim().toUpperCase();
    if (!bobbinNo) throw validationError("bobbin_no is required");
    return bobbinNo;
};

const num = (v) => (v === undefined || v === null || v === "" ? 0 : Number(v));
const round3 = (v) => Number(Number(v).toFixed(3));
const LOCK_BUSY = "55P03";

const lockedQuery = async (db, sql, params, busyMessage) => {
    try {
        return await db.query(sql, params);
    } catch (e) {
        if (e.code === LOCK_BUSY) throw validationError(busyMessage);
        throw e;
    }
};

// Tables with a bobbin_no column that are NOT downstream usage.
const NOT_DOWNSTREAM = new Set(["bobbin_entries", "pt_entry", "transactions"]);

/** Same rule the PT entry uses to auto-mark flaws MISSED after `done` km. */
const FLAW_REACHED = `($2::numeric > (pos1::numeric + 2.1) OR $2::numeric >= pos2::numeric)`;

/**
 * Read everything the reversal needs and work out whether it is allowed.
 * Changes nothing.
 * @param {object}  db       pg client (inside BEGIN when lock = true) or pool
 * @param {string}  bobbinNo
 * @param {boolean} lock     take NOWAIT row locks (reversal) or not (preview)
 */
const analyzeBobbin = async (db, bobbinNo, lock) => {
    const forUpdate = lock ? "FOR UPDATE NOWAIT" : "";
    const busy = "This bobbin / spool is being used by another process right now. Try again in a minute.";

    // V1 PT entry + bobbin
    const ptRes = await lockedQuery(
        db,
        `SELECT pt_entry_id, spool_id, fid, bobbin_no, pt_length, no, is_break,
                is_sample, is_last, after_rejection
           FROM pt_entry
          WHERE bobbin_no = $1
            AND fid IS NOT NULL AND fid <> ''
          ${forUpdate}`,
        [bobbinNo],
        busy
    );
    if (ptRes.rows.length === 0) {
        throw validationError("There is no PT entry against this bobbin_no.");
    }
    const pt = ptRes.rows[0];
    const spoolId = pt.spool_id;

    const bobbinRes = await lockedQuery(
        db,
        `SELECT bobbin_no, spool_id, fiber_length, is_pv, d2_issue, is_d2, is_h2, h2_issue,
                is_h2_after, is_qc_out, dispatch_status, temp_grade, final_grade
           FROM bobbin_entries
          WHERE bobbin_no = $1
          ${forUpdate}`,
        [bobbinNo],
        busy
    );
    if (bobbinRes.rows.length === 0) {
        throw validationError("There is no bobbin entry against this bobbin_no.");
    }
    const bobbin = bobbinRes.rows[0];
    const blockers = [];

    // V2 spool stock (locked: no PT entry on this spool meanwhile)
    const stockRes = await lockedQuery(
        db,
        `SELECT batch_id, balance_qty, p_count, last_fid, pending_after_rejection
           FROM mat_stock
          WHERE batch_id = $1
          ${forUpdate}`,
        [spoolId],
        busy
    );
    const stock = stockRes.rows[0] || null;
    if (!stock) blockers.push(`Material stock not found for spool ${spoolId}.`);

    // V3 entries AFTER this bobbin, by the running entry number of the spool
    // (pt_entry.no: 1, 2, 3 ... ; pt_entry_id only for rows without a no).
    //   - a later bobbin (has FID)  -> reverse that bobbin first
    //   - a later scrap / rejection -> checked against its SCRAP transaction below
    const afterRes = await db.query(
        `SELECT pt_entry_id, no, fid, bobbin_no, pt_length, pt_scrap, is_break, pt_scrap_reason
           FROM pt_entry
          WHERE spool_id = $1
            AND pt_entry_id <> $2
            AND CASE
                  WHEN no IS NOT NULL AND $3::int IS NOT NULL THEN no > $3::int
                  ELSE pt_entry_id > $2
                END
          ORDER BY COALESCE(no, 0), pt_entry_id`,
        [spoolId, pt.pt_entry_id, pt.no]
    );
    const hasFid = (r) => r.fid !== null && String(r.fid).trim() !== "";
    const laterBobbins = afterRes.rows.filter(hasFid);
    const laterScraps = afterRes.rows.filter((r) => !hasFid(r));
    if (laterBobbins.length > 0) {
        blockers.push(
            `This is not the latest bobbin of spool ${spoolId}. Reverse the later bobbin(s) first: ` +
                `${laterBobbins.map((r) => r.bobbin_no || r.fid).join(", ")}.`
        );
    }
    if (blockers.length === 0 && stock && String(stock.last_fid || "") !== String(pt.fid || "")) {
        blockers.push(
            `Spool stock is not at this bobbin (last FID ${stock.last_fid}, bobbin FID ${pt.fid}). ` +
                `Only the latest bobbin can be reversed.`
        );
    }

    // V4a downstream flags on bobbin_entries
    const isTrue = (v) => v === true || String(v).trim().toLowerCase() === "true";
    const flagUses = [];
    if (isTrue(bobbin.is_pv)) flagUses.push("PV done");
    if (isTrue(bobbin.d2_issue) || isTrue(bobbin.is_d2)) flagUses.push("D2 issued");
    if (isTrue(bobbin.h2_issue) || isTrue(bobbin.is_h2) || isTrue(bobbin.is_h2_after)) flagUses.push("H2 ageing");
    if (isTrue(bobbin.is_qc_out)) flagUses.push("QC out done");
    if (String(bobbin.temp_grade || "").trim() || String(bobbin.final_grade || "").trim()) flagUses.push("graded");
    const ds = String(bobbin.dispatch_status || "").trim().toUpperCase();
    if (ds && ds !== "NO") flagUses.push(`dispatch status ${ds}`);

    // V4b any other table holding this bobbin_no
    const tablesRes = await db.query(
        `SELECT table_name
           FROM information_schema.columns
          WHERE table_schema = 'public'
            AND column_name = 'bobbin_no'
            AND table_name NOT LIKE '%\\_log' ESCAPE '\\'
          ORDER BY table_name`
    );
    const tableUses = [];
    for (const { table_name: t } of tablesRes.rows) {
        if (NOT_DOWNSTREAM.has(t)) continue;
        const r = await db.query(`SELECT 1 FROM "${t}" WHERE bobbin_no = $1 LIMIT 1`, [bobbinNo]);
        if (r.rows.length > 0) tableUses.push(t);
    }

    // V4c later transactions (LTL / MTM keep the bobbin in comp_batch)
    const laterTxnRes = await db.query(
        `SELECT DISTINCT "type", UPPER(TRIM(COALESCE(ud_type, ''))) AS ud_type
           FROM transactions
          WHERE comp_batch = $1
            AND COALESCE(reverse_status, false) = false`,
        [bobbinNo]
    );
    const txnUses = laterTxnRes.rows.map((r) =>
        r.ud_type ? `${String(r.type).trim()} ${r.ud_type}` : String(r.type).trim()
    );

    const uses = [...flagUses, ...tableUses, ...txnUses.map((t) => `transaction ${t}`)];
    if (uses.length > 0) {
        blockers.push(`This bobbin is already used downstream (${uses.join(", ")}). We cannot process the reversal.`);
    }

    // V5 + V6 FG / UD transactions (locked: the scheduler skips them meanwhile)
    const txnRes = await lockedQuery(
        db,
        `SELECT transaction_id, "type", ud_type, status, reverse_status, inspection_lot, created_at
           FROM transactions
          WHERE fg_batch = $1
            AND "type" IN ('FG', 'UD')
          ORDER BY transaction_id DESC
          ${forUpdate}`,
        [bobbinNo],
        "This bobbin is being posted to SAP right now. Try again in a minute."
    );
    const fgRows = txnRes.rows.filter((r) => String(r.type).trim().toUpperCase() === "FG");
    const udRows = txnRes.rows.filter(
        (r) => String(r.type).trim().toUpperCase() === "UD" && r.reverse_status !== true
    );
    const sapPosted = fgRows.some((r) => r.status === true && r.reverse_status !== true);

    // V3b scrap / rejection entries after this bobbin: each one created a SCRAP
    // transaction for the spool (comp_batch = spool_id) at or after this bobbin's
    // FG row (the auto PT-break scrap in the same DB transaction, so the same
    // created_at). Any of them not reverse_status = true -> reverse the scrap first.
    let legacyAutoScrap = null;
    const fgRow = fgRows[fgRows.length - 1]; // oldest FG row = the one this PT entry created
    if (laterScraps.length > 0) {
        // compared in SQL: created_at has microseconds, a JS Date only ms
        const sinceSql = fgRow
            ? `AND created_at >= (SELECT created_at FROM transactions WHERE transaction_id = $2)`
            : "";
        const scrapTxnRes = await db.query(
            `SELECT transaction_id, conf_qty, status, reverse_status
               FROM transactions
              WHERE "type" = 'SCRAP'
                AND comp_batch = $1
                ${sinceSql}
              ORDER BY transaction_id DESC`,
            fgRow ? [spoolId, fgRow.transaction_id] : [spoolId]
        );
        const openScrapTxns = scrapTxnRes.rows.filter((r) => r.reverse_status !== true);

        const isAutoScrap = (r) =>
            r.pt_scrap === true &&
            r.is_break === true &&
            String(r.pt_scrap_reason || "").trim().toUpperCase() === "BREAK";

        if (openScrapTxns.length > 0) {
            const list = laterScraps
                .map((r) => `entry no ${r.no ?? "-"} (${num(r.pt_length)} km${isAutoScrap(r) ? ", PT break" : ""})`)
                .join(", ");
            blockers.push(
                `Scrap entry exists after this bobbin on spool ${spoolId}: ${list}. ` +
                    `Reverse the scrap first (Transaction Reversal > Scrap > PT), then reverse this bobbin.`
            );
        } else if (
            scrapTxnRes.rows.length === 0 &&
            laterScraps.length === 1 &&
            pt.is_break === true &&
            isAutoScrap(laterScraps[0])
        ) {
            // Old PT entry (before auto scraps were posted to SAP): its auto scrap has
            // no transaction at all, so it is removed together with the bobbin.
            legacyAutoScrap = laterScraps[0];
        } else if (scrapTxnRes.rows.length === 0) {
            blockers.push(
                `Scrap entry exists after this bobbin on spool ${spoolId} with no SCRAP transaction. ` +
                    `Reverse the scrap first (Transaction Reversal > Scrap > PT), then reverse this bobbin.`
            );
        }
        // else: every later scrap transaction is reverse_status = true -> allowed;
        // those scrap rows are left as they are.
    }
    const autoScrap = legacyAutoScrap;

    if (udRows.some((r) => r.status === true)) {
        blockers.push("UD is already posted to SAP for this bobbin. Reverse the UD first, then retry the PT reversal.");
    }

    let conf = null;
    if (sapPosted) {
        const confRes = await db.query(
            `SELECT order_conf_id, order_no, confrmation_no, confirmation_counter, confirmed_qty
               FROM order_conf
              WHERE fg_batch = $1
                AND COALESCE(cancelling_flag, false) = false
              ORDER BY order_conf_id DESC
              LIMIT 1`,
            [bobbinNo]
        );
        conf = confRes.rows[0] || null;
        if (!conf || conf.confrmation_no == null || conf.confirmation_counter == null) {
            blockers.push(
                "FG transaction is posted to SAP but no confirmation (order_conf) was found for this bobbin."
            );
        }
    }

    // Spool state
    const allocRes = await db.query(
        `SELECT is_pt_complete, pt_machine_no
           FROM pt_allocation
          WHERE spool_id = $1
          ORDER BY pt_allocation_id DESC
          LIMIT 1`,
        [spoolId]
    );
    const alloc = allocRes.rows[0] || null;
    const spoolComplete = alloc?.is_pt_complete === true;

    // Previous good entry -> new last_fid / sample target
    const prevRes = await db.query(
        `SELECT pt_entry_id, fid, bobbin_no
           FROM pt_entry
          WHERE spool_id = $1
            AND pt_entry_id < $2
            AND fid IS NOT NULL AND fid <> ''
          ORDER BY pt_entry_id DESC
          LIMIT 1`,
        [spoolId, pt.pt_entry_id]
    );
    const prev = prevRes.rows[0] || null;
    let newLastFid = prev?.fid || null;
    if (!newLastFid) {
        const sf = await db.query(`SELECT spool_fid FROM draw_entry WHERE spool_id = $1`, [spoolId]);
        newLastFid = sf.rows[0]?.spool_fid || spoolId;
    }

    const autoScrapLength = autoScrap ? num(autoScrap.pt_length) : 0;
    const restoreQty = round3(num(pt.pt_length) + autoScrapLength);
    const currentBalance = stock ? num(stock.balance_qty) : null;

    return {
        bobbin_no: bobbinNo,
        fid: pt.fid,
        spool_id: spoolId,
        pt_entry_id: pt.pt_entry_id,
        pt_length: num(pt.pt_length),
        is_break: pt.is_break === true,
        is_sample: pt.is_sample === true,
        is_last: pt.is_last === true,
        after_rejection: pt.after_rejection || null,
        auto_scrap_entry_id: autoScrap?.pt_entry_id ?? null,
        auto_scrap_length: autoScrapLength,
        restore_qty: restoreQty,
        current_spool_balance: currentBalance,
        new_spool_balance: currentBalance === null ? null : round3(currentBalance + restoreQty),
        new_p_count: stock ? Math.max(num(stock.p_count) - 1, 0) : null,
        new_last_fid: newLastFid,
        sample_moves_to: pt.is_sample === true ? prev?.bobbin_no || null : null,
        sample_target_entry_id: pt.is_sample === true ? prev?.pt_entry_id ?? null : null,
        spool_complete: spoolComplete,
        sap_posted: sapPosted,
        conf,
        blockers,
        can_reverse: blockers.length === 0,
    };
};

const toPreview = (a) => {
    const { conf, sample_target_entry_id, pt_entry_id, auto_scrap_entry_id, ...rest } = a;
    return { ...rest, has_auto_scrap: auto_scrap_entry_id !== null, order_no: conf?.order_no ?? null };
};

/** Preview: what a PT reversal of this bobbin would do. Changes nothing, takes no locks. */
export const previewPtReversal = async (rawBobbinNo) => {
    const bobbinNo = normalizeBobbinNo(rawBobbinNo);
    const analysis = await analyzeBobbin(pool, bobbinNo, false);
    return { success: true, ...toPreview(analysis) };
};

/**
 * Reverse the PT entry of the latest bobbin of a spool.
 * @param {string} rawBobbinNo
 * @param {string} reversedBy  emp_id from the MES JWT
 */
export const reversePtEntry = async (rawBobbinNo, reversedBy) => {
    const bobbinNo = normalizeBobbinNo(rawBobbinNo);
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const a = await analyzeBobbin(client, bobbinNo, true);
        if (a.blockers.length > 0) throw validationError(a.blockers.join(" "));

        const spoolId = a.spool_id;

        // ── MES mirror of ptEntryS ──

        // auto PT-break scrap row of this entry, then the entry and its bobbin
        if (a.auto_scrap_entry_id) {
            await client.query(`DELETE FROM pt_entry WHERE pt_entry_id = $1`, [a.auto_scrap_entry_id]);
        }
        await client.query(`DELETE FROM pt_entry WHERE pt_entry_id = $1`, [a.pt_entry_id]);
        await client.query(`DELETE FROM bobbin_entries WHERE bobbin_no = $1`, [bobbinNo]);

        // spool stock; pending_after_rejection back to what this entry consumed
        // (also removes the auto scrap's PT_SCRAP mark)
        const stockRes = await client.query(
            `UPDATE mat_stock
                SET balance_qty = COALESCE(balance_qty, 0) + $2,
                    p_count = GREATEST(COALESCE(p_count, 0) - 1, 0),
                    last_fid = $3,
                    pending_after_rejection = $4
              WHERE batch_id = $1
          RETURNING balance_qty, p_count, last_fid`,
            [spoolId, a.restore_qty, a.new_last_fid, a.after_rejection]
        );

        // PT break count
        if (a.is_break) {
            await client.query(
                `UPDATE draw_entry
                    SET pt_break_count = GREATEST(COALESCE(pt_break_count, 0) - 1, 0)
                  WHERE spool_id = $1`,
                [spoolId]
            );
        }

        // flaws: total PT-done length of the remaining entries
        const doneRes = await client.query(
            `SELECT COALESCE(SUM(pt_length::numeric), 0) AS total_done FROM pt_entry WHERE spool_id = $1`,
            [spoolId]
        );
        const newDone = Number(doneRes.rows[0].total_done) || 0;
        // MISSED flaws the remaining entries would not have auto-missed -> PENDING
        await client.query(
            `UPDATE pt_flaw_details
                SET status = 'PENDING', is_done = FALSE
              WHERE spool_id = $1
                AND status = 'MISSED'
                AND NOT ${FLAW_REACHED}`,
            [spoolId, newDone]
        );
        // BOOKED flaws lying wholly beyond the remaining entries -> PENDING
        await client.query(
            `UPDATE pt_flaw_details
                SET status = 'PENDING', is_done = FALSE
              WHERE spool_id = $1
                AND status = 'BOOKED'
                AND pos1::numeric >= $2::numeric`,
            [spoolId, newDone]
        );

        // is_last: the spool has balance again
        const newBalance = Number(stockRes.rows[0]?.balance_qty);
        if (newBalance > 0) {
            await client.query(
                `UPDATE pt_entry SET is_last = FALSE WHERE spool_id = $1 AND is_last = TRUE`,
                [spoolId]
            );
        }

        // sample flag moves to the previous bobbin
        if (a.is_sample && a.sample_target_entry_id) {
            await client.query(`UPDATE pt_entry SET is_sample = TRUE WHERE pt_entry_id = $1`, [
                a.sample_target_entry_id,
            ]);
        }

        // completed spool -> deallocated (re-allocatable); running spool untouched
        if (a.spool_complete) {
            await client.query(
                `UPDATE pt_allocation
                    SET is_pt_complete = FALSE,
                        pt_machine_no = 0
                  WHERE spool_id = $1`,
                [spoolId]
            );
        }

        // FG row out of the queue for good; unposted UD rows marked reversed
        await client.query(
            `UPDATE transactions
                SET reverse_status = true,
                    status = false
              WHERE fg_batch = $1
                AND "type" = 'FG'`,
            [bobbinNo]
        );
        await client.query(
            `UPDATE transactions
                SET reverse_status = true
              WHERE fg_batch = $1
                AND "type" = 'UD'
                AND COALESCE(status, false) = false
                AND COALESCE(reverse_status, false) = false`,
            [bobbinNo]
        );

        // SAP-side records of a posted confirmation
        if (a.sap_posted && a.conf) {
            await client.query(`UPDATE order_conf SET cancelling_flag = true WHERE order_conf_id = $1`, [
                a.conf.order_conf_id,
            ]);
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

        // log BEFORE SAP (anything that can fail runs before SAP is called)
        const logRes = await client.query(
            `INSERT INTO pt_reverse_log
                (bobbin_no, spool_id, fiber_length, is_last, is_sample, reversed_by,
                 fid, auto_scrap_length, restored_qty, spool_was_complete, sample_moved_to,
                 sap_posted, order_no, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, CURRENT_TIMESTAMP)
          RETURNING id`,
            [
                bobbinNo,
                spoolId,
                a.pt_length,
                a.is_last,
                a.is_sample,
                reversedBy ?? null,
                a.fid,
                a.auto_scrap_length,
                a.restore_qty,
                a.spool_complete,
                a.sample_moves_to,
                a.sap_posted,
                a.conf?.order_no ?? null,
            ]
        );
        const logId = logRes.rows[0].id;

        // ── SAP last ──
        let sapResult;
        if (a.sap_posted) {
            sapResult = await cancelConfirmationInSAP(bobbinNo, a.conf, {
                operation: "PT_REVERSAL_CANCEL_CONFIRMATION",
                referenceType: "BOBBIN",
            });
        } else {
            sapResult = {
                success: true,
                skipped: true,
                message: "FG transaction was not posted to SAP. SAP reversal skipped.",
            };
        }

        // After SAP succeeded nothing may abort the MES transaction: store the
        // reply inside a SAVEPOINT (a failure there only undoes that step).
        if (sapResult?.sap_response) {
            await client.query("SAVEPOINT store_sap_reply");
            try {
                await client.query(`UPDATE pt_reverse_log SET sap_response = $2 WHERE id = $1`, [
                    logId,
                    JSON.stringify(sapResult.sap_response),
                ]);
                await client.query("RELEASE SAVEPOINT store_sap_reply");
            } catch (logErr) {
                await client.query("ROLLBACK TO SAVEPOINT store_sap_reply");
                console.error("[PT Reversal] could not store SAP reply (reversal kept):", logErr.message);
            }
        }

        await client.query("COMMIT");

        const stockRow = stockRes.rows[0];
        return {
            success: true,
            message: "PT entry reversed successfully",
            bobbin_no: bobbinNo,
            fid: a.fid,
            spool_id: spoolId,
            restored_qty: a.restore_qty,
            auto_scrap_removed: a.auto_scrap_entry_id !== null,
            spool_balance_qty: stockRow ? Number(stockRow.balance_qty) : null,
            spool_p_count: stockRow ? Number(stockRow.p_count) : null,
            spool_last_fid: stockRow ? stockRow.last_fid : null,
            sample_moved_to: a.sample_moves_to,
            spool_reopened: a.spool_complete,
            sap: sapResult,
        };
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
};

export default reversePtEntry;
