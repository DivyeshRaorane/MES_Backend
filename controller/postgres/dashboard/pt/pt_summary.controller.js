import { getPtSummaryS } from "../../../../services/dashboard/pt/pt_summary.service.js";

export const getPtSummaryC = async (req, res) => {
  try {
    const { date } = req.query; // optional ?date=YYYY-MM-DD
    const data = await getPtSummaryS(date || null);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Dashboard PT Summary Error:", error);
    res.status(500).json({ success: false, message: "Failed to load PT summary" });
  }
};
