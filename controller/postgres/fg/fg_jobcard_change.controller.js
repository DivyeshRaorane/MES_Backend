import { getJobCardColorBobbinsS, updateBobbinRequireColorS } from "../../../services/fg/fg_jobcard_change.service.js";

export const getJobCardChangeBobbinsC = async (req, res) => {
    try {
        const col_jcard_no = decodeURIComponent(req.params.col_jcard_no);
        const result = await getJobCardColorBobbinsS(col_jcard_no);

        if (!result.success) {
            return res.status(result.status || 404).json({ success: false, message: result.message });
        }

        res.status(200).json(result);
    } catch (error) {
        console.error("Job Card Change (get) Error:", error.message);
        res.status(500).json({ success: false, message: error.message });
    }
};

export const updateJobCardChangeColorC = async (req, res) => {
    try {
        const { fg_color_id } = req.params;
        const { require_color } = req.body;
        const result = await updateBobbinRequireColorS(fg_color_id, require_color);

        if (!result.success) {
            // business-rule rejection (started/locked/unchanged) -> 400, pass fresh row back
            return res.status(result.status || 400).json(result);
        }

        res.status(200).json(result);
    } catch (error) {
        console.error("Job Card Change (update) Error:", error.message);
        res.status(500).json({ success: false, message: error.message });
    }
};
