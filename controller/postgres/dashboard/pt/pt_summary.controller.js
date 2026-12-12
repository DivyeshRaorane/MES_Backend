import { getPtSummaryS } from "../../../../services/dashboard/pt/pt_summary.service.js";

export const getPtSummaryC = async (req, res) => {
  try {
    // optional ?from=YYYY-MM-DD&to=YYYY-MM-DD (range) or legacy ?date=YYYY-MM-DD (single day)
    const { from, to, date } = req.query;
    const data = await getPtSummaryS(from || date || null, to || date || null);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Dashboard PT Summary Error:", error);
    res.status(500).json({ success: false, message: "Failed to load PT summary" });
  }
};
