import { getPt2hrsDashboardS } from "../../../../services/dashboard/pt/pt_2hrs.service.js";

export const getPt2hrsDashboardC = async (req, res) => {
  try {
    const { up_to_now, include_zero_machines } = req.query;
    const data = await getPt2hrsDashboardS(
      up_to_now !== "false",
      include_zero_machines !== "false"
    );
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Dashboard PT 2-Hours Error:", error);
    res.status(500).json({ success: false, message: "Failed to load PT 2-hour dashboard" });
  }
};
