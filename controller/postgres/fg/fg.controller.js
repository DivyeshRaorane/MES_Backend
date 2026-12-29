import { validateColorS, submitColorS } from "../../../services/fg/fg_color.service.js";
import { validateRewindS, submitRewindS } from "../../../services/fg/fg_rewind.service.js";
import { getFiberInformationS } from "../../../services/fg/fg_fiber_information.service.js";
import {
    getDispatchScanS,
    saveDispatchScanDraftS,
    getDispatchScanDraftS,
    deleteDispatchScanDraftS,
    clearDispatchScanDraftS,
} from "../../../services/fg/fg_dispatch_scan.service.js";

export const validateColorC = async (req, res) => {
    try {
        const { bobbin_no } = req.params;
        const { require_color } = req.query;
        const result = await validateColorS(bobbin_no, require_color);

        if (!result.success) {
            return res.status(400).json({ success: false, message: result.message });
        }

        res.status(200).json({ success: true, data: result.data });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

export const submitColorC = async (req, res) => {
    try {
        const emp_id = req.user.emp_id;
        const result = await submitColorS({ ...req.body, logged_in_user: emp_id });
        res.status(201).json(result);
    } catch (error) {
        console.error("FG Color Error:", error.message);
        res.status(500).json({ success: false, message: error.message });
    }
};

export const validateRewindC = async (req, res) => {
    try {
        const { bobbin_no } = req.params;
        const result = await validateRewindS(bobbin_no);

        if (!result.success) {
            return res.status(400).json({ success: false, message: result.message });
        }

        res.status(200).json({ success: true, data: result.data });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

export const submitRewindC = async (req, res) => {
    try {
        const emp_id = req.user.emp_id;
        const result = await submitRewindS({ ...req.body, logged_in_user: emp_id });
        res.status(201).json(result);
    } catch (error) {
        console.error("FG Rewind Error:", error.message);
        res.status(500).json({ success: false, message: error.message });
    }
};

export const fiberInformationC = async (req, res) => {
    try {
        const { search_value, search_type } = req.query;

        if (!search_value) {
            return res.status(400).json({ success: false, message: "search_value is required" });
        }

        const result = await getFiberInformationS(search_value, search_type);

        if (!result.success) {
            return res.status(result.status || 500).json({ success: false, message: result.message });
        }

        res.status(200).json({ success: true, data: result.data });
    } catch (error) {
        console.error("Fiber Information Error:", error.message);
        res.status(500).json({ success: false, message: "Internal server error" });
    }
};

export const dispatchScanC = async (req, res) => {
    try {
        const { bobbin_no } = req.params;

        if (!bobbin_no) {
            return res.status(400).json({ success: false, message: "bobbin_no is required" });
        }

        const result = await getDispatchScanS(bobbin_no.trim());

        if (!result.success) {
            return res.status(result.status || 500).json({
                success: false,
                message: result.message,
                ...(result.length_mismatch && {
                    length_mismatch: true,
                    length_check: result.length_check,
                }),
            });
        }

        res.status(200).json({ success: true, data: result.data });
    } catch (error) {
        console.error("Dispatch Scan Error:", error.message);
        res.status(500).json({ success: false, message: "Internal server error" });
    }
};

/* ── Dispatch Scan DRAFT (per-user list, scoped by the operator's emp_id) ── */

// POST /fg/dispatch-scan/draft  body { bobbin_no }
export const saveDispatchScanDraftC = async (req, res) => {
    try {
        const scanned_by = req.user?.emp_id;
        if (!scanned_by) {
            return res.status(401).json({ success: false, message: "Not authenticated" });
        }

        const bobbin_no = (req.body?.bobbin_no || "").trim();
        if (!bobbin_no) {
            return res.status(400).json({ success: false, message: "bobbin_no is required" });
        }

        await saveDispatchScanDraftS(bobbin_no, scanned_by);
        res.status(201).json({ success: true });
    } catch (error) {
        console.error("Dispatch Scan Draft Save Error:", error.message);
        res.status(500).json({ success: false, message: "Internal server error" });
    }
};

// GET /fg/dispatch-scan/draft  → only the caller's bobbins
export const getDispatchScanDraftC = async (req, res) => {
    try {
        const scanned_by = req.user?.emp_id;
        if (!scanned_by) {
            return res.status(401).json({ success: false, message: "Not authenticated" });
        }

        const result = await getDispatchScanDraftS(scanned_by);
        res.status(200).json({ success: true, data: result.data });
    } catch (error) {
        console.error("Dispatch Scan Draft List Error:", error.message);
        res.status(500).json({ success: false, message: "Internal server error" });
    }
};

// DELETE /fg/dispatch-scan/draft/:bobbin_no  → only from the caller's list
export const deleteDispatchScanDraftC = async (req, res) => {
    try {
        const scanned_by = req.user?.emp_id;
        if (!scanned_by) {
            return res.status(401).json({ success: false, message: "Not authenticated" });
        }

        const bobbin_no = (req.params?.bobbin_no || "").trim();
        if (!bobbin_no) {
            return res.status(400).json({ success: false, message: "bobbin_no is required" });
        }

        await deleteDispatchScanDraftS(bobbin_no, scanned_by);
        res.status(200).json({ success: true });
    } catch (error) {
        console.error("Dispatch Scan Draft Delete Error:", error.message);
        res.status(500).json({ success: false, message: "Internal server error" });
    }
};

// DELETE /fg/dispatch-scan/draft  (clear the caller's list)
export const clearDispatchScanDraftC = async (req, res) => {
    try {
        const scanned_by = req.user?.emp_id;
        if (!scanned_by) {
            return res.status(401).json({ success: false, message: "Not authenticated" });
        }

        await clearDispatchScanDraftS(scanned_by);
        res.status(200).json({ success: true });
    } catch (error) {
        console.error("Dispatch Scan Draft Clear Error:", error.message);
        res.status(500).json({ success: false, message: "Internal server error" });
    }
};
