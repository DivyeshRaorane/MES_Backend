import { getQcShiftS } from "../../../../services/dashboard/qc/qc_shift.service.js";

export const getQcShiftC = async (req, res) => {
  try {
    // optional ?from=YYYY-MM-DD&to=YYYY-MM-DD (range) or legacy ?date=YYYY-MM-DD (single day)
    const { from, to, date } = req.query;
    const data = await getQcShiftS(from || date || null, to || date || null);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Dashboard QC Shift Error:", error);
    res.status(500).json({ success: false, message: "Failed to load QC shift counts" });
  }
};
