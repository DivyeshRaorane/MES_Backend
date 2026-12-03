import { getFgStockS } from "../../../../services/dashboard/fg/fg_stock.service.js";

export const getFgStockC = async (req, res) => {
  try {
    const data = await getFgStockS();
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Dashboard FG Stock Error:", error);
    res.status(500).json({ success: false, message: "Failed to load FG stock" });
  }
};
