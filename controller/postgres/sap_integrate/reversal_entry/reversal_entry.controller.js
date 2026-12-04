import {
    reverseDrawEntry,
    previewDrawReversal,
} from "../../../../services/sap_integrate/reversal_entry/GRN/draw_reversal.js";
import {
    reversePtEntry,
    previewPtReversal,
} from "../../../../services/sap_integrate/reversal_entry/GRN/pt_reversal.service.js";
import {
    reverseRewindingEntry,
    previewRewindingReversal,
} from "../../../../services/sap_integrate/reversal_entry/GRN/rewinding_reversal.service.js";
import {
    reverseColoringEntry,
    previewColoringReversal,
} from "../../../../services/sap_integrate/reversal_entry/GRN/coloring_reversal.service.js";
import {
    reverseScrapEntry,
    previewScrapReversal,
} from "../../../../services/sap_integrate/reversal_entry/SCRAP/scrap_reversal.service.js";
import { reverseUdEntry } from "../../../../services/sap_integrate/reversal_entry/UD/ud_reversal.service.js";
import { makeUdEntry } from "../../../../services/sap_integrate/reversal_entry/UD/ud_make.service.js";

/**
 * Reversal / make-UD controllers.
 *
 * Error mapping:
 *   err.code = "VALIDATION" -> 400 (a rule was not met, nothing was changed)
 *   err.code = "SAP_ERROR"  -> 502 (SAP rejected the call, nothing was changed locally)
 *   anything else           -> 500
 *
 * The user (emp_id) comes from the MES JWT (req.user).
 */

const sendError = (res, label, error) => {
    console.error(`[${label}] Error:`, error.message);

    if (error.code === "VALIDATION") {
        return res.status(400).json({ success: false, message: error.message });
    }
    if (error.code === "SAP_ERROR") {
        return res.status(502).json({
            success: false,
            message: error.message,
            sap_response: error.sap_response ?? null,
        });
    }
    return res.status(500).json({ success: false, message: error.message });
};

/**
 * POST /api/reversal/draw
 * body: { "spool_id": "..." }
 */
export const reverseDrawEntryC = async (req, res) => {
    try {
        const result = await reverseDrawEntry(req.body?.spool_id, req.user?.emp_id);
        return res.status(200).json(result);
    } catch (error) {
        return sendError(res, "Draw Reversal", error);
    }
};

/**
 * GET /api/reversal/draw/preview?spool_id=...
 * What a draw reversal would do and whether it is allowed. Changes nothing.
 */
export const previewDrawReversalC = async (req, res) => {
    try {
        const result = await previewDrawReversal(req.query?.spool_id);
        return res.status(200).json(result);
    } catch (error) {
        return sendError(res, "Draw Reversal Preview", error);
    }
};

/**
 * GET /api/reversal/pt/preview?bobbin_no=...
 * What a PT reversal would do and whether it is allowed. Changes nothing.
 */
export const previewPtReversalC = async (req, res) => {
    try {
        const result = await previewPtReversal(req.query?.bobbin_no);
        return res.status(200).json(result);
    } catch (error) {
        return sendError(res, "PT Reversal Preview", error);
    }
};

/**
 * POST /api/reversal/pt
 * body: { "bobbin_no": "..." }
 */
export const reversePtEntryC = async (req, res) => {
    try {
        const result = await reversePtEntry(req.body?.bobbin_no, req.user?.emp_id);
        return res.status(200).json(result);
    } catch (error) {
        return sendError(res, "PT Reversal", error);
    }
};

/**
 * GET /api/reversal/rewinding/preview?bobbin_no=...   (child bobbin)
 * What a rewinding reversal would do and whether it is allowed. Changes nothing.
 */
export const previewRewindingReversalC = async (req, res) => {
    try {
        const result = await previewRewindingReversal(req.query?.bobbin_no);
        return res.status(200).json(result);
    } catch (error) {
        return sendError(res, "Rewinding Reversal Preview", error);
    }
};

/**
 * POST /api/reversal/rewinding
 * body: { "bobbin_no": "..." }   (child bobbin)
 */
export const reverseRewindingEntryC = async (req, res) => {
    try {
        const result = await reverseRewindingEntry(req.body?.bobbin_no, req.user?.emp_id);
        return res.status(200).json(result);
    } catch (error) {
        return sendError(res, "Rewinding Reversal", error);
    }
};

/**
 * GET /api/reversal/coloring/preview?bobbin_no=...   (coloured child bobbin)
 * What a colouring reversal would do and whether it is allowed. Changes nothing.
 */
export const previewColoringReversalC = async (req, res) => {
    try {
        const result = await previewColoringReversal(req.query?.bobbin_no);
        return res.status(200).json(result);
    } catch (error) {
        return sendError(res, "Coloring Reversal Preview", error);
    }
};

/**
 * POST /api/reversal/coloring
 * body: { "bobbin_no": "..." }   (coloured child bobbin)
 */
export const reverseColoringEntryC = async (req, res) => {
    try {
        const result = await reverseColoringEntry(req.body?.bobbin_no, req.user?.emp_id);
        return res.status(200).json(result);
    } catch (error) {
        return sendError(res, "Coloring Reversal", error);
    }
};

/**
 * GET /api/reversal/scrap/preview?module=PT|REWINDING|COLORING&key=...
 * key = spool_id (PT) or parent bobbin_no. The latest scrap and whether it can
 * be reversed. Changes nothing.
 */
export const previewScrapReversalC = async (req, res) => {
    try {
        const result = await previewScrapReversal(req.query?.module, req.query?.key);
        return res.status(200).json(result);
    } catch (error) {
        return sendError(res, "Scrap Reversal Preview", error);
    }
};

/**
 * POST /api/reversal/scrap
 * body: { "module": "PT" | "REWINDING" | "COLORING", "key": "...", "entry_id": 123 }
 * entry_id = the entry the preview showed (refused if the latest entry changed).
 */
export const reverseScrapEntryC = async (req, res) => {
    try {
        const result = await reverseScrapEntry(
            req.body?.module,
            req.body?.key,
            req.body?.entry_id,
            req.user?.emp_id
        );
        return res.status(200).json(result);
    } catch (error) {
        return sendError(res, "Scrap Reversal", error);
    }
};

/**
 * POST /api/reversal/ud
 * body: { "bobbin_no": "...", "ud_type": "UD1" }
 */
export const reverseUdEntryC = async (req, res) => {
    try {
        const result = await reverseUdEntry(
            req.body?.bobbin_no,
            req.body?.ud_type,
            req.user?.emp_id
        );
        return res.status(200).json(result);
    } catch (error) {
        return sendError(res, "UD Reversal", error);
    }
};

/**
 * POST /api/reversal/ud/make
 * body: { "bobbin_no": "...", "ud_type": "UD1" }
 */
export const makeUdEntryC = async (req, res) => {
    try {
        const result = await makeUdEntry(
            req.body?.bobbin_no,
            req.body?.ud_type,
            req.user?.emp_id
        );
        return res.status(200).json(result);
    } catch (error) {
        return sendError(res, "Make UD", error);
    }
};
