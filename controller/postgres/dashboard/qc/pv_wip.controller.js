import { getPvWipS } from "../../../../services/dashboard/qc/pv_wip.service.js";

export const getPvWipC = async (req, res) => {
  try {
    const data = await getPvWipS();
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Dashboard PV WIP Error:", error);
    res.status(500).json({ success: false, message: "Failed to load PV WIP" });
  }
};
