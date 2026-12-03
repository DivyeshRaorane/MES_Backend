import { getQc2hrsDashboardS } from "../../../../services/dashboard/qc/qc_2hrs.service.js";

export const getQc2hrsDashboardC = async (req, res) => {
  try {
    const { up_to_now } = req.query;
    const data = await getQc2hrsDashboardS(up_to_now !== "false");
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Dashboard QC 2-Hours Error:", error);
    res.status(500).json({ success: false, message: "Failed to load QC 2-hour dashboard" });
  }
};
