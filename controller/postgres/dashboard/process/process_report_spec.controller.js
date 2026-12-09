import {
  getProcessReportSpecS,
  upsertProcessReportSpecS,
} from "../../../../services/dashboard/process/process_report_spec.service.js";
import { getQcColumns } from "../../../../services/dashboard/process/process_report.service.js";

export const getProcessReportSpecC = async (req, res) => {
  try {
    const data = await getProcessReportSpecS();
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Process Report Spec (get) Error:", error);
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

// Body: { specs: [{ column_name, min_1, min_2, max_1, max_2, is_active }] }
export const upsertProcessReportSpecC = async (req, res) => {
  try {
    const specs = Array.isArray(req.body?.specs)
      ? req.body.specs
      : (req.body?.column_name ? [req.body] : null);
    const updatedBy = req.user?.userId ?? req.user?.username ?? null;
    const count = await upsertProcessReportSpecS(specs, updatedBy !== null ? String(updatedBy) : null);
    res.status(200).json({ success: true, message: "Process Report spec saved", updated: count });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getProcessReportQcColumnsC = async (req, res) => {
  try {
    const data = await getQcColumns();
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Process Report QC columns Error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};
