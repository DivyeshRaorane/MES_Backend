import { getD2WipS } from "../../../../services/dashboard/qc/d2_wip.service.js";

export const getD2WipC = async (req, res) => {
  try {
    const data = await getD2WipS();
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Dashboard D2 WIP Error:", error);
    res.status(500).json({ success: false, message: "Failed to load D2 WIP" });
  }
};
