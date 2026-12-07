import { getTestWipS } from "../../../../services/dashboard/qc/test_wip.service.js";

export const getSpectralWipC = async (req, res) => {
  try {
    const data = await getTestWipS("spectral");
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Dashboard Spectral WIP Error:", error);
    res.status(500).json({ success: false, message: "Failed to load Spectral WIP" });
  }
};
