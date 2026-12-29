import { createDrawShiftPlanS, getDrawShiftPlanByDateShiftS, updateDrawShiftPlanS } from "../../../services/draw_shift_plan/draw_shift_plan.service.js";

export const createDrawShiftPlanC = async (req, res) => {
    try {
        const emp_id = req.user.emp_id;
        const result = await createDrawShiftPlanS({ ...req.body, logged_in_user: emp_id });
        res.status(201).json(result);
    } catch (error) {
        console.error("Draw Shift Plan Error:", error.message);
        res.status(500).json({ success: false, message: error.message });
    }
};

export const updateDrawShiftPlanC = async (req, res) => {
    try {
        const emp_id = req.user.emp_id;
        const { plan_date, shift, towers } = req.body;
        if (!plan_date || !shift) {
            return res.status(400).json({ success: false, message: "plan_date and shift are required" });
        }
        if (!Array.isArray(towers) || towers.length !== 4) {
            return res.status(400).json({ success: false, message: "towers must contain exactly 4 entries (one per draw tower)." });
        }
        const result = await updateDrawShiftPlanS({ ...req.body, logged_in_user: emp_id });
        if (result?.found === false) {
            return res.status(404).json(result);
        }
        res.status(200).json(result);
    } catch (error) {
        console.error("Update Draw Shift Plan Error:", error.message);
        res.status(500).json({ success: false, message: error.message });
    }
};

export const getDrawShiftPlanByDateShiftC = async (req, res) => {
    try {
        const { plan_date, shift } = req.query;
        if (!plan_date || !shift) {
            return res.status(400).json({ success: false, message: "plan_date and shift are required" });
        }
        const result = await getDrawShiftPlanByDateShiftS({ plan_date, shift });
        res.status(200).json(result);
    } catch (error) {
        console.error("Get Draw Shift Plan Error:", error.message);
        res.status(500).json({ success: false, message: error.message });
    }
};
