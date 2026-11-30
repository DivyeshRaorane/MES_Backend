import { getMbendSpecS, upsertMbendSpecS } from "../../../services/qc_entry/mbend_spec.service.js";

export const getMbendSpecC = async (req, res) => {
    try {
        const data = await getMbendSpecS();
        res.status(200).json({ success: true, data });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// Body: { specs: [{ column_name, min_value, max_value, is_mandatory }] }
// A single object { column_name, ... } is also accepted.
export const upsertMbendSpecC = async (req, res) => {
    try {
        const specs = Array.isArray(req.body?.specs)
            ? req.body.specs
            : (req.body?.column_name ? [req.body] : null);
        const updatedBy = req.user?.userId ?? req.user?.username ?? null;
        const count = await upsertMbendSpecS(specs, updatedBy !== null ? String(updatedBy) : null);
        res.status(200).json({ success: true, message: "MBend spec saved", updated: count });
    } catch (error) {
        res.status(error.statusCode || 500).json({ success: false, message: error.message });
    }
};
