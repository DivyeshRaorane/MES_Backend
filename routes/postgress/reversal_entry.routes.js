import express from "express";
import {
    reverseDrawEntryC,
    previewDrawReversalC,
    reversePtEntryC,
    previewPtReversalC,
    reverseRewindingEntryC,
    previewRewindingReversalC,
    reverseColoringEntryC,
    previewColoringReversalC,
    reverseScrapEntryC,
    previewScrapReversalC,
    reverseUdEntryC,
    makeUdEntryC,
} from "../../controller/postgres/sap_integrate/reversal_entry/reversal_entry.controller.js";
import { requirePermission } from "../../middleware/permission.middleware.js";

const router = express.Router();

// Reversals live under Admin > General Admin > Entry Services, so they need the
// General Admin permission (admins always pass; fails open until the permission
// tables are migrated, like every other requirePermission route).
const canReverse = requirePermission("admin.masters");

// Draw (spool) reversal preview. query: ?spool_id=
router.get("/reversal/draw/preview", canReverse, previewDrawReversalC);

// Draw (spool) reversal. body: { spool_id }
router.post("/reversal/draw", canReverse, reverseDrawEntryC);

// PT reversal preview. query: ?bobbin_no=
router.get("/reversal/pt/preview", canReverse, previewPtReversalC);

// PT reversal. body: { bobbin_no }
router.post("/reversal/pt", canReverse, reversePtEntryC);

// Rewinding reversal preview. query: ?bobbin_no= (child bobbin)
router.get("/reversal/rewinding/preview", canReverse, previewRewindingReversalC);

// Rewinding reversal. body: { bobbin_no } (child bobbin)
router.post("/reversal/rewinding", canReverse, reverseRewindingEntryC);

// Coloring reversal preview. query: ?bobbin_no= (coloured child bobbin)
router.get("/reversal/coloring/preview", canReverse, previewColoringReversalC);

// Coloring reversal. body: { bobbin_no } (coloured child bobbin)
router.post("/reversal/coloring", canReverse, reverseColoringEntryC);

// Scrap reversal preview. query: ?module=PT|REWINDING|COLORING&key= (spool_id or parent bobbin_no)
router.get("/reversal/scrap/preview", canReverse, previewScrapReversalC);

// Scrap reversal (latest scrap). body: { module, key, entry_id }
router.post("/reversal/scrap", canReverse, reverseScrapEntryC);

// UD reversal. body: { bobbin_no, ud_type }
router.post("/reversal/ud", canReverse, reverseUdEntryC);

// Make UD again after a UD reversal. body: { bobbin_no, ud_type }
router.post("/reversal/ud/make", canReverse, makeUdEntryC);

export default router;
