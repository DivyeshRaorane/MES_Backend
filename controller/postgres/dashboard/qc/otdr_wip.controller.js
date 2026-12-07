import { getTestWipS } from "../../../../services/dashboard/qc/test_wip.service.js";

export const getOtdrWipC = async (req, res) => {
  try {
    const data = await getTestWipS("otdr");
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Dashboard OTDR WIP Error:", error);
    res.status(500).json({ success: false, message: "Failed to load OTDR WIP" });
  }
};
