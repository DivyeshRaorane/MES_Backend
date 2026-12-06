import { buildProcessReportWorkbook } from "../../../../services/dashboard/process/process_report_excel.service.js";
import {
  parseFilters,
  bobbinScopeOk,
  runProcessFunction,
  getProcessOptionsS,
} from "../../../../services/dashboard/process/process_report.service.js";

const handler = (kind) => async (req, res) => {
  try {
    const f = parseFilters(req.query);

    if (f.from && f.to && f.from > f.to) {
      return res.status(400).json({ success: false, message: "From date is after To date" });
    }
    if ((kind === "bobbin" || kind === "lengthmap") && !bobbinScopeOk(f)) {
      return res.status(400).json({
        success: false,
        message: "Select a preform, spool or bobbin first",
      });
    }

    const data = await runProcessFunction(kind, f);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error(`Process Report (${kind}) Error:`, error.message);
    res.status(500).json({ success: false, message: "Failed to load process report" });
  }
};

export const getProcessOverviewC = handler("overview");
export const getProcessPreformC = handler("preform");
export const getProcessSpoolC = handler("spool");
export const getProcessBobbinC = handler("bobbin");
export const getProcessGradeC = handler("grade");
export const getProcessTowerC = handler("tower");
export const getProcessPtMachineC = handler("ptmachine");
export const getProcessDaywiseC = handler("daywise");
export const getProcessRewindC = handler("rewind");
export const getProcessColoringC = handler("coloring");
export const getProcessLengthMapC = handler("lengthmap");
export const getProcessPreformBarC = handler("preformbar");

/** Full Excel workbook (all sheets) for the current filters. */
export const exportProcessReportC = async (req, res) => {
  try {
    const f = parseFilters(req.query);
    if (f.from && f.to && f.from > f.to) {
      return res.status(400).json({ success: false, message: "From date is after To date" });
    }
    const wb = await buildProcessReportWorkbook(f);
    const stamp = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="Process_Report_${stamp}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error("Process Report Export Error:", error);
    if (!res.headersSent) res.status(500).json({ success: false, message: "Failed to build process report Excel" });
    else res.end();
  }
};

export const getProcessOptionsC = async (req, res) => {
  try {
    res.status(200).json({ success: true, data: await getProcessOptionsS() });
  } catch (error) {
    console.error("Process Report Options Error:", error.message);
    res.status(500).json({ success: false, message: "Failed to load filter options" });
  }
};
