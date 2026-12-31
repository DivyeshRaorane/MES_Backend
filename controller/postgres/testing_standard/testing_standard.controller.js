import { getTestingStandardsS } from "../../../services/testing_standard/testing_standard.service.js";

// GET /api/testing-standards?qa_testing=Temperature&is_active=true  (both optional)
export const getTestingStandardsC = async (req, res) => {
    try {
        const { qa_testing, is_active } = req.query;

        let flag = null;
        if (is_active !== undefined) {
            flag = is_active === "true" ? true : is_active === "false" ? false : undefined;
            if (flag === undefined) {
                return res.status(400).json({ success: false, message: "is_active must be true or false", data: null });
            }
        }

        const result = await getTestingStandardsS({ qa_testing: qa_testing || null, is_active: flag });
        res.status(200).json({ success: true, message: "Testing standards fetched successfully", data: result });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message, data: null });
    }
};
