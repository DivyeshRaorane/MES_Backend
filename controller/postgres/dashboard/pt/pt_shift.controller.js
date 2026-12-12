import { getPtShiftS } from "../../../../services/dashboard/pt/pt_shift.service.js";

export const getPtShiftC = async (req, res) => {
  try {
    // optional ?from=YYYY-MM-DD&to=YYYY-MM-DD (range) or legacy ?date=YYYY-MM-DD (single day)
    const { from, to, date } = req.query;
    const data = await getPtShiftS(from || date || null, to || date || null);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Dashboard PT Shift Error:", error);
    res.status(500).json({ success: false, message: "Failed to load PT shift summary" });
  }
};
