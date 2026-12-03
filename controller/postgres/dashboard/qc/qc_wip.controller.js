import { getQcWipS } from "../../../../services/dashboard/qc/qc_wip.service.js";

export const getQcWipC = async (req, res) => {
  try {
    const data = await getQcWipS();
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Dashboard QC WIP Error:", error);
    res.status(500).json({ success: false, message: "Failed to load QC WIP" });
  }
};
