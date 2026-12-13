import { getBobbinAllDetailsS } from "../../../services/fiber_details/fiber_details.service.js";

/**
 * POST /api/fiber-details
 * Body: { bobbin_nos: ["B001", "B002", ...] }   // bulk
 *    or { bobbin_no: "B001" }                    // single
 *
 * Returns the full per-bobbin details produced by fn_bobbin_all_details.
 */
export const getFiberDetailsC = async (req, res) => {
    try {
        const body = req.body || {};
        let list = body.bobbin_nos;

        // Accept a single bobbin_no as well, or a comma-separated string.
        if (!list && body.bobbin_no != null) list = [body.bobbin_no];
        if (typeof list === "string") list = list.split(",");

        if (!Array.isArray(list) || list.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Provide bobbin_nos (array) or bobbin_no (single).",
            });
        }

        const { rows, requested, found, missing } = await getBobbinAllDetailsS(list);

        return res.status(200).json({
            success: true,
            data: rows,
            meta: {
                requested_count: requested.length,
                found_count: found.length,
                missing_count: missing.length,
                missing,
            },
        });
    } catch (error) {
        console.error("Fiber details error:", error);
        return res.status(500).json({ success: false, message: error.message });
    }
};
