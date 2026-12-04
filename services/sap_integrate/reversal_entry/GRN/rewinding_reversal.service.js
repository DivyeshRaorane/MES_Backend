import pool from "../../../../db/postgres.js";
import { cancelConfirmationInSAP } from "./draw_reversal.js";

/**
 * Rewinding reversal: the mirror of saveRewindingS
 * (services/rewinding/rewinding.service.js) for a GOOD entry, i.e. one child
 * bobbin (an entry with a FID) rewound from a parent bobbin.
 *
 * RULE: only the LATEST child of a parent can be reversed: no later child
 * (rewinding_entry with a FID, same parent_bobbin_no, higher rewinding_id) may
 * exist, and its FID must be fg_rewind.last_child_fid (the rewinding screen
 * builds the next FID letter from it).
 *
 * SCRAP FIRST: a scrap entry after the child (manual scrap, or the automatic
 * leftover scrap <= 2.1 km) blocks the reversal while its SCRAP transaction
 * (transactions.type = 'SCRAP', comp_batch = parent, at/after the child's FG
 * row) is not reverse_status = true: "reverse the scrap first".
 * Scraps before the child never block.
 *
 * The child must not be used anywhere downstream: any row for it in a table
 * with a bobbin_no column (QC, PV, D2, coloring, packing, tray, fg_rewind ...),
 * a downstream flag on bobbin_entries, rewound again (parent_bobbin_no), or a
 * transactions row with comp_batch = child (LTL / MTM / a grandchild).
 * A posted UD on the child blocks it (reverse the UD first); an unposted one is
 * marked reversed.
 *
 * Mirror steps (one MES transaction):
 *   rewinding entry                               reversal
 *   -------------------------------------------   ---------------------------------------------
 *   insert rewinding_entry + child bobbin_entries delete both
 *   fg_rewind: balance - length, count + 1,       balance + length, count - 1, last_child_fid =
 *     last_child_fid = FID, is_rew_done            previous child's FID (or NULL), is_rew_done = false
 *   (done) qc_entry / qc_entry_temp is_rew_done   is_rew_done = false (parent is open again)
 *   insert FG transactions row                    reverse_status = true, status = false
 *   (SAP post) order_conf + order_hdr.gr_qty      cancelling_flag = true, gr_qty - confirmed_qty
 *                                                 rewinding_reverse_log row
 *
 * NOT undone: rewind_instr rows closed by the entry. rewind_instr has no link to
 * the rewinding_entry that closed them, so they stay done (reopen by hand if
 * needed).
 *
 * SAP goes LAST: every MES change (and the log row) is made first, then the
 * confirmation is cancelled (only when the FG row was posted), then COMMIT.
 * If SAP fails, the whole MES transaction rolls back: nothing changes.
 *
 * Table needed: Schemas/postgresql/rewinding_reverse_log.sql
 */

const validationError = (message) => {
    const err = new Error(message);
    err.code = "VALIDATION";
    return err;
};

export const normalizeChildBobbinNo = (v) => {
    const bobbinNo = v === undefined || v === null ? "" : String(v).trim().toUpperCase();
    if (!bobbinNo) throw validationError("bobbin_no is required");
    return bobbinNo;
};

const num = (v) => (v === undefined || v === null || v === "" ? 0 : Number(v));
const round3 = (v) => Number(Number(v).toFixed(3));
const hasFid = (r) => r.fid !== null && r.fid !== undefined && String(r.fid).trim() !== "";
const isTrue = (v) => v === true || String(v).trim().toLowerCase() === "true";
const LOCK_BUSY = "55P03";

const lockedQuery = async (db, sql, params, busyMessage) => {
    try {
        return await db.query(sql, params);
    } catch (e) {
        if (e.code === LOCK_BUSY) throw validationError(busyMessage);
        throw e;
    }
};

// Tables with a bobbin_no column that are NOT downstream usage of the child.
// rewinding_entry is checked separately (the child's own row, and the auto
// leftover scrap row also carries the child's bobbin_no).
const NOT_DOWNSTREAM = new Set(["bobbin_entries", "transactions", "rewinding_entry"]);

/**
 * Read everything the reversal needs and work out whether it is allowed.
 * Changes nothing.
 * @param {object}  db       pg client (inside BEGIN when lock = true) or pool
 * @param {string}  bobbinNo child bobbin_no
 * @param {boolean} lock     take NOWAIT row locks (reversal) or not (preview)
 */
const analyzeChild = async (db, bobbinNo, lock) => {
    const forUpdate = lock ? "FOR UPDATE NOWAIT" : "";
    const busy = "This bobbin is being changed by another process right now. Try again in a minute.";

    // V1 the child's rewinding entry (a good entry: has a FID, not a scrap)
    const entryRes = await lockedQuery(
        db,
        `SELECT rewinding_id, parent_bobbin_no, bobbin_no, fiber_length, fid, is_scrap, created_at
           FROM rewinding_entry
          WHERE bobbin_no = $1
            AND fid IS NOT NULL AND fid <> ''
            AND COALESCE(is_scrap, false) = false
          ORDER BY rewinding_id DESC
          ${forUpdate}`,
        [bobbinNo],
        busy
    );
    if (entryRes.rows.length === 0) {
        throw validationError("There is no rewinding entry (child bobbin) against this bobbin_no.");
    }
    if (entryRes.rows.length > 1) {
        throw validationError(
            `More than one rewinding entry exists for bobbin ${bobbinNo}. Please check the data first.`
        );
    }
    const entry = entryRes.rows[0];
    const parentNo = entry.parent_bobbin_no;
    if (!parentNo) throw validationError("The rewinding entry of this bobbin has no parent bobbin.");

    const childRes = await lockedQuery(
        db,
        `SELECT bobbin_no, fid, fiber_length, is_pv, d2_issue, is_d2, is_h2, h2_issue,
                is_h2_after, is_qc_out, dispatch_status, temp_grade, final_grade
           FROM bobbin_entries
          WHERE bobbin_no = $1
          ${forUpdate}`,
        [bobbinNo],
        busy
    );
    if (childRes.rows.length === 0) {
        throw validationError("There is no bobbin entry against this bobbin_no.");
    }
    const child = childRes.rows[0];
    const blockers = [];

    // V2 the parent's rewind record (locked: no rewinding entry meanwhile)
    const rewRes = await lockedQuery(
        db,
        `SELECT fg_rewind_id, bobbin_no, total_length, balance_length, count, last_child_fid, is_rew_done
           FROM fg_rewind
          WHERE bobbin_no = $1
          ${forUpdate}`,
        [parentNo],
        "The parent bobbin is being rewound right now. Try again in a minute."
    );
    const rew = rewRes.rows.length === 1 ? rewRes.rows[0] : null;
    if (rewRes.rows.length === 0) {
        blockers.push(`Rewinding record (fg_rewind) not found for parent bobbin ${parentNo}.`);
    } else if (rewRes.rows.length > 1) {
        blockers.push(
            `Parent bobbin ${parentNo} has ${rewRes.rows.length} rewinding records (fg_rewind). Please fix the data first.`
        );
    }

    const parentRes = await db.query(`SELECT is_d2 FROM bobbin_entries WHERE bobbin_no = $1`, [parentNo]);
    const parentIsD2 = isTrue(parentRes.rows[0]?.is_d2);

    // V3 entries AFTER this child on the same parent
    const afterRes = await db.query(
        `SELECT rewinding_id, bobbin_no, fid, fiber_length, is_scrap, remark
           FROM rewinding_entry
          WHERE parent_bobbin_no = $1
            AND rewinding_id > $2
          ORDER BY rewinding_id`,
        [parentNo, entry.rewinding_id]
    );
    const laterChildren = afterRes.rows.filter((r) => hasFid(r) && r.is_scrap !== true);
    const laterScraps = afterRes.rows.filter((r) => !(hasFid(r) && r.is_scrap !== true));
    if (laterChildren.length > 0) {
        blockers.push(
            `This is not the latest child of parent bobbin ${parentNo}. Reverse the later bobbin(s) first: ` +
                `${laterChildren.map((r) => r.bobbin_no || r.fid).join(", ")}.`
        );
    }
    if (blockers.length === 0 && rew && String(rew.last_child_fid || "") !== String(entry.fid)) {
        blockers.push(
            `Rewinding record is not at this bobbin (last child FID ${rew.last_child_fid || "-"}, ` +
                `bobbin FID ${entry.fid}). Only the latest child can be reversed.`
        );
    }

    // V4 FG / UD transactions of the child (locked: the scheduler skips them meanwhile)
    const txnRes = await lockedQuery(
        db,
        `SELECT transaction_id, "type", ud_type, status, reverse_status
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
    const fgRow = fgRows[fgRows.length - 1] || null; // oldest = the one the rewinding entry created

    // V5 scrap entries after this child: each one created a SCRAP transaction for
    // the parent (comp_batch = parent) at/after the child's FG row (the automatic
    // leftover scrap in the same DB transaction, so the same created_at).
    if (laterScraps.length > 0) {
        // compared in SQL: created_at has microseconds, a JS Date only ms
        const sinceSql = fgRow
            ? `AND created_at >= (SELECT created_at FROM transactions WHERE transaction_id = $2)`
            : "";
        const scrapTxnRes = await db.query(
            `SELECT transaction_id, reverse_status
               FROM transactions
              WHERE "type" = 'SCRAP'
                AND comp_batch = $1
                ${sinceSql}`,
            fgRow ? [parentNo, fgRow.transaction_id] : [parentNo]
        );
        const open = scrapTxnRes.rows.filter((r) => r.reverse_status !== true);
        if (open.length > 0 || scrapTxnRes.rows.length === 0) {
            const list = laterScraps
                .map((r) => {
                    const auto = String(r.remark || "").toLowerCase().startsWith("auto scrap");
                    return `${num(r.fiber_length)} km${auto ? " (auto leftover scrap)" : ""}`;
                })
                .join(", ");
            blockers.push(
                `Scrap entry exists after this bobbin on parent ${parentNo}: ${list}. ` +
                    `Reverse the scrap first (Transaction Reversal > Scrap > Rewinding), then reverse this bobbin.`
            );
        }
        // else: every later scrap transaction is reverse_status = true -> allowed
    }

    // V6a downstream flags on the child (is_d2 is copied from the parent at
    // rewinding, so it only counts when the parent did not have it)
    const flagUses = [];
    if (isTrue(child.is_pv)) flagUses.push("PV done");
    if (isTrue(child.d2_issue) || (isTrue(child.is_d2) && !parentIsD2)) flagUses.push("D2 issued");
    if (isTrue(child.h2_issue) || isTrue(child.is_h2) || isTrue(child.is_h2_after)) flagUses.push("H2 ageing");
    if (isTrue(child.is_qc_out)) flagUses.push("QC out done");
    if (String(child.temp_grade || "").trim() || String(child.final_grade || "").trim()) flagUses.push("graded");
    const ds = String(child.dispatch_status || "").trim().toUpperCase();
    if (ds && ds !== "NO") flagUses.push(`dispatch status ${ds}`);

    // V6b any other table holding the child's bobbin_no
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

    // V6c rewound again (the child is itself a parent)
    const asParent = await db.query(
        `SELECT 1 FROM rewinding_entry WHERE parent_bobbin_no = $1 LIMIT 1`,
        [bobbinNo]
    );
    if (asParent.rows.length > 0) tableUses.push("rewound again");

    // V6d transactions consuming the child (LTL / MTM / a grandchild's FG)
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

    if (udRows.some((r) => r.status === true)) {
        blockers.push("UD is already posted to SAP for this bobbin. Reverse the UD first, then retry the rewinding reversal.");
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

    // previous child -> new last_child_fid
    const prevRes = await db.query(
        `SELECT fid, bobbin_no
           FROM rewinding_entry
          WHERE parent_bobbin_no = $1
            AND rewinding_id < $2
            AND fid IS NOT NULL AND fid <> ''
            AND COALESCE(is_scrap, false) = false
          ORDER BY rewinding_id DESC
          LIMIT 1`,
        [parentNo, entry.rewinding_id]
    );
    const prev = prevRes.rows[0] || null;

    const length = round3(num(entry.fiber_length));
    const currentBalance = rew ? round3(num(rew.balance_length)) : null;
    const newBalance = currentBalance === null ? null : round3(currentBalance + length);
    if (rew && rew.total_length !== null && newBalance > round3(num(rew.total_length))) {
        blockers.push(
            `Balance after reversal (${newBalance} km) would exceed the parent's total length ` +
                `(${round3(num(rew.total_length))} km). Please check the data first.`
        );
    }

    return {
        bobbin_no: bobbinNo,
        fid: entry.fid,
        parent_bobbin_no: parentNo,
        rewinding_id: entry.rewinding_id,
        fiber_length: length,
        fg_rewind_id: rew?.fg_rewind_id ?? null,
        total_length: rew ? round3(num(rew.total_length)) : null,
        current_balance: currentBalance,
        new_balance: newBalance,
        new_count: rew ? Math.max(num(rew.count) - 1, 0) : null,
        new_last_child_fid: prev?.fid || null,
        previous_child: prev?.bobbin_no || null,
        rewinding_was_done: rew?.is_rew_done === true,
        sap_posted: sapPosted,
        conf,
        blockers,
        can_reverse: blockers.length === 0,
    };
};

const toPreview = (a) => {
    const { conf, rewinding_id, fg_rewind_id, ...rest } = a;
    return { ...rest, order_no: conf?.order_no ?? null };
};

/** Preview: what a rewinding reversal of this child would do. Changes nothing, takes no locks. */
export const previewRewindingReversal = async (rawBobbinNo) => {
    const bobbinNo = normalizeChildBobbinNo(rawBobbinNo);
    const analysis = await analyzeChild(pool, bobbinNo, false);
    return { success: true, ...toPreview(analysis) };
};

/**
 * Reverse the rewinding entry of the latest child bobbin of a parent.
 * @param {string} rawBobbinNo child bobbin_no
 * @param {string} reversedBy  emp_id from the MES JWT
 */
export const reverseRewindingEntry = async (rawBobbinNo, reversedBy) => {
    const bobbinNo = normalizeChildBobbinNo(rawBobbinNo);
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const a = await analyzeChild(client, bobbinNo, true);
        if (a.blockers.length > 0) throw validationError(a.blockers.join(" "));

        const parentNo = a.parent_bobbin_no;

        // ── MES mirror of saveRewindingS ──
        await client.query(`DELETE FROM rewinding_entry WHERE rewinding_id = $1`, [a.rewinding_id]);
        await client.query(`DELETE FROM bobbin_entries WHERE bobbin_no = $1`, [bobbinNo]);

        const rewRes = await client.query(
            `UPDATE fg_rewind
                SET balance_length = COALESCE(balance_length, 0) + $2,
                    count = GREATEST(COALESCE(count, 0) - 1, 0),
                    last_child_fid = $3,
                    is_rew_done = false
              WHERE fg_rewind_id = $1
          RETURNING balance_length, count, last_child_fid`,
            [a.fg_rewind_id, a.fiber_length, a.new_last_child_fid]
        );

        // the parent has balance again -> rewinding is open again
        await client.query(`UPDATE qc_entry SET is_rew_done = false WHERE bobbin_no = $1`, [parentNo]);
        await client.query(`UPDATE qc_entry_temp SET is_rew_done = false WHERE bobbin_no = $1`, [parentNo]);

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
            `INSERT INTO rewinding_reverse_log
                (bobbin_no, parent_bobbin_no, fid, fiber_length, balance_before, balance_after,
                 new_last_child_fid, rewinding_was_done, sap_posted, order_no, reversed_by, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CURRENT_TIMESTAMP)
          RETURNING id`,
            [
                bobbinNo,
                parentNo,
                a.fid,
                a.fiber_length,
                a.current_balance,
                a.new_balance,
                a.new_last_child_fid,
                a.rewinding_was_done,
                a.sap_posted,
                a.conf?.order_no ?? null,
                reversedBy ?? null,
            ]
        );
        const logId = logRes.rows[0].id;

        // ── SAP last ──
        let sapResult;
        if (a.sap_posted) {
            sapResult = await cancelConfirmationInSAP(bobbinNo, a.conf, {
                operation: "REWINDING_REVERSAL_CANCEL_CONFIRMATION",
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
                await client.query(`UPDATE rewinding_reverse_log SET sap_response = $2 WHERE id = $1`, [
                    logId,
                    JSON.stringify(sapResult.sap_response),
                ]);
                await client.query("RELEASE SAVEPOINT store_sap_reply");
            } catch (logErr) {
                await client.query("ROLLBACK TO SAVEPOINT store_sap_reply");
                console.error("[Rewinding Reversal] could not store SAP reply (reversal kept):", logErr.message);
            }
        }

        await client.query("COMMIT");

        const rewRow = rewRes.rows[0];
        return {
            success: true,
            message: "Rewinding entry reversed successfully",
            bobbin_no: bobbinNo,
            fid: a.fid,
            parent_bobbin_no: parentNo,
            restored_qty: a.fiber_length,
            parent_balance_length: rewRow ? Number(rewRow.balance_length) : null,
            parent_count: rewRow ? Number(rewRow.count) : null,
            parent_last_child_fid: rewRow ? rewRow.last_child_fid : null,
            sap: sapResult,
        };
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
};

export default reverseRewindingEntry;
