import { getPtStockS } from "../../../../services/dashboard/pt/pt_stock.service.js";

export const getPtStockC = async (req, res) => {
  try {
    const data = await getPtStockS();
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Dashboard PT Stock Error:", error);
    res.status(500).json({ success: false, message: "Failed to load PT stock" });
  }
};
