import { createTestingStandardAdminS, updateTestingStandardAdminS } from "../../../services/admin/testing_standard_admin.service.js";

const sendError = (res, error) => {
    // 23505 = unique violation (category + name unique index)
    if (error.code === "23505") {
        return res.status(409).json({ success: false, message: "This standard already exists for the selected category", data: null });
    }
    const status = error.status || 500;
    res.status(status).json({ success: false, message: error.message, data: null });
};

// POST /api/admin/testing-standards
export const createTestingStandardAdminC = async (req, res) => {
    try {
        const result = await createTestingStandardAdminS(req.body);
        res.status(201).json({ success: true, message: "Testing standard created successfully", data: result });
    } catch (error) {
        sendError(res, error);
    }
};

// PUT /api/admin/testing-standards/:testing_standard_id
export const updateTestingStandardAdminC = async (req, res) => {
    try {
        const { testing_standard_id } = req.params;
        const result = await updateTestingStandardAdminS(testing_standard_id, req.body);
        res.status(200).json({ success: true, message: "Testing standard updated successfully", data: result });
    } catch (error) {
        sendError(res, error);
    }
};
