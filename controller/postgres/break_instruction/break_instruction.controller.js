import {
    getAllBreakInstructionsS,
    getBreakInstructionByIdS,
    createBreakInstructionS,
    updateBreakInstructionS,
    deleteBreakInstructionS
} from "../../../services/break_instruction/break_instruction.service.js";

// GET /api/break-instruction
export const getAllBreakInstructionsC = async (req, res) => {
    try {
        const data = await getAllBreakInstructionsS();
        res.status(200).json({ success: true, data });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: "Something went wrong", error: error.message });
    }
};

// GET /api/break-instruction/:id
export const getBreakInstructionByIdC = async (req, res) => {
    try {
        const { id } = req.params;
        const data = await getBreakInstructionByIdS(id);
        if (!data) {
            return res.status(404).json({ success: false, message: "Break instruction not found" });
        }
        res.status(200).json({ success: true, data });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: "Something went wrong", error: error.message });
    }
};

// POST /api/admin/breakinstructions
export const createBreakInstructionC = async (req, res) => {
    try {
        const result = await createBreakInstructionS(req.body);
        if (result?.duplicate) {
            return res.status(400).json({ success: false, message: result.message });
        }
        res.status(201).json({ success: true, data: result });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /api/admin/breakinstructions/:id
export const updateBreakInstructionC = async (req, res) => {
    try {
        const { id } = req.params;
        const result = await updateBreakInstructionS(id, req.body);
        if (result?.duplicate) {
            return res.status(400).json({ success: false, message: result.message });
        }
        if (!result) {
            return res.status(404).json({ success: false, message: "Break instruction not found" });
        }
        res.status(200).json({ success: true, message: "Updated successfully", data: result });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// DELETE /api/admin/breakinstructions/:id (Soft delete)
export const deleteBreakInstructionC = async (req, res) => {
    try {
        const { id } = req.params;
        const result = await deleteBreakInstructionS(id);
        if (!result) {
            return res.status(404).json({ success: false, message: "Break instruction not found" });
        }
        res.status(200).json({ success: true, message: "Deleted successfully", data: result });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: error.message });
    }
};
