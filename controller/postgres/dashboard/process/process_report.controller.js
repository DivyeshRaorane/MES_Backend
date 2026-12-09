import { getProcessReportS, parseRange } from "../../../../services/dashboard/process/process_report.service.js";

export const getProcessReportC = async (req, res) => {
  try {
    const range = parseRange(req.query);
    const scope = req.query.scope === "preform" ? "preform" : "range";
    const data = await getProcessReportS({ ...range, scope });
    res.status(200).json({ success: true, data });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, message: error.message });
    console.error("Process Report Error:", error);
    res.status(500).json({ success: false, message: "Failed to load process report" });
  }
};
