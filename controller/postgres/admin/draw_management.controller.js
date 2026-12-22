import {
    createDrawUserAdminS, updateDrawUserAdminS,
    getAllDrawTowersS, createDrawTowerS, updateDrawTowerS,
    getAllFiberCutReasonsS, createFiberCutReasonS, updateFiberCutReasonS,
    getAllWindingObsS, createWindingObsS, updateWindingObsS,
    getAllDrawRejectionReasonsS, getActiveDrawRejectionReasonsS,
    createDrawRejectionReasonS, updateDrawRejectionReasonS
} from "../../../services/admin/draw_management.service.js";

// Draw Users
export const createDrawUserC = async (req, res) => {
    try {
        const result = await createDrawUserAdminS(req.body);
        res.status(201).json({ success: true, data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

export const updateDrawUserC = async (req, res) => {
    try {
        const { draw_user_id } = req.params;
        const result = await updateDrawUserAdminS(draw_user_id, req.body);
        res.status(200).json({ success: true, data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// Draw Towers
export const getAllDrawTowersC = async (req, res) => {
    try {
        const result = await getAllDrawTowersS();
        res.status(200).json({ success: true, data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

export const createDrawTowerC = async (req, res) => {
    try {
        const result = await createDrawTowerS(req.body);
        res.status(201).json({ success: true, data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

export const updateDrawTowerC = async (req, res) => {
    try {
        const { tower_id } = req.params;
        const result = await updateDrawTowerS(tower_id, req.body);
        res.status(200).json({ success: true, data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// Fiber Cut Reasons
export const getAllFiberCutReasonsC = async (req, res) => {
    try {
        const result = await getAllFiberCutReasonsS();
        res.status(200).json({ success: true, data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

export const createFiberCutReasonC = async (req, res) => {
    try {
        const result = await createFiberCutReasonS(req.body);
        if (result?.duplicate) {
            return res.status(400).json({ success: false, message: result.message });
        }
        res.status(201).json({ success: true, data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

export const updateFiberCutReasonC = async (req, res) => {
    try {
        const { dfcr_id } = req.params;
        const result = await updateFiberCutReasonS(dfcr_id, req.body);
        if (result?.duplicate) {
            return res.status(400).json({ success: false, message: result.message });
        }
        res.status(200).json({ success: true, message: "Updated successfully", data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// Winding Observations
export const getAllWindingObsC = async (req, res) => {
    try {
        const result = await getAllWindingObsS();
        res.status(200).json({ success: true, data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

export const createWindingObsC = async (req, res) => {
    try {
        const result = await createWindingObsS(req.body);
        res.status(201).json({ success: true, data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

export const updateWindingObsC = async (req, res) => {
    try {
        const { wind_obs_id } = req.params;
        const result = await updateWindingObsS(wind_obs_id, req.body);
        res.status(200).json({ success: true, data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// Draw Rejection Reasons
// Admin list (all, incl. disabled)
export const getAllDrawRejectionReasonsC = async (req, res) => {
    try {
        const result = await getAllDrawRejectionReasonsS();
        res.status(200).json({ success: true, data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// Dropdown read (PT Entry) — active only
export const getActiveDrawRejectionReasonsC = async (req, res) => {
    try {
        const result = await getActiveDrawRejectionReasonsS();
        res.status(200).json({ success: true, data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

export const createDrawRejectionReasonC = async (req, res) => {
    try {
        const result = await createDrawRejectionReasonS(req.body);
        if (result?.duplicate) {
            return res.status(400).json({ success: false, message: result.message });
        }
        res.status(201).json({ success: true, data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

export const updateDrawRejectionReasonC = async (req, res) => {
    try {
        const { draw_rejection_reason_id } = req.params;
        const result = await updateDrawRejectionReasonS(draw_rejection_reason_id, req.body);
        if (result?.duplicate) {
            return res.status(400).json({ success: false, message: result.message });
        }
        res.status(200).json({ success: true, message: "Updated successfully", data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
