import { getFgStockByVendorS } from "../../../../services/dashboard/fg/fg_stock_vendor.service.js";

export const getFgStockByVendorC = async (req, res) => {
  try {
    const data = await getFgStockByVendorS();
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Dashboard FG Stock by Vendor Error:", error);
    res.status(500).json({ success: false, message: "Failed to load FG stock by vendor" });
  }
};
