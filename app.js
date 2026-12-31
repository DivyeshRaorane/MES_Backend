import express from "express";
import cors from "cors"
import testRoutes from "./routes/dt1/test_route.js";
import test2Routes from "./routes/dt2/test2_route.js";
import test3Routes from "./routes/dt3/test3_route.js";
import test4Routes from "./routes/dt4/test4_route.js";
import departmetRoutes from "./routes/postgress/department_routes.js"
import userRoutes from "./routes/postgress/user_routes.js"
import preformDataRoutes from "./routes/postgress/preform_data.routes.js"
import { startShedular } from "./schedulars/preform_data.shedular.js";
import { startMailSchedular } from "./schedulars/mail.schedular.js";
import preformAcceptRoutes from "./routes/postgress/preform_accept.routes.js"
import handleJoinRoutes from "./routes/postgress/handle_join.routes.js"
import drawTowerRoutes from "./routes/postgress/draw_tower.routes.js"
import dashboardDrawRoutes from "./routes/postgress/dashboard_draw.routes.js"
import dashboardPtRoutes from "./routes/postgress/dashboard_pt.routes.js"
import dashboardQcRoutes from "./routes/postgress/dashboard_qc.routes.js"
import dashboardFgRoutes from "./routes/postgress/dashboard_fg.routes.js"
import dashboardProcessRoutes from "./routes/postgress/dashboard_process.routes.js"
import preformAllocationRoutes from "./routes/postgress/preform_allocation.routes.js"
import drawEntryRoutes from "./routes/postgress/draw_entry.routes.js"
import towerDataRoutes from "./routes/sql/tower_data.routes.js"
import shiftRoutes from "./routes/postgress/shift.routes.js"
import drawUsersRoutes from "./routes/postgress/draw_user.routes.js"
import windingObservationRoutes from "./routes/postgress/winding_observation.routes.js"
import drawFiberCutReasonRoutes from "./routes/postgress/draw_fiber_cut_reason.route.js"
import ptMachineRoutes from "./routes/postgress/pt_machine.routes.js"
import ptUsersRoutes from "./routes/postgress/pt_user.routes.js"
import ptAllocationRoutes from "./routes/postgress/pt_allocation.routes.js"
import bobbinColorRoutes from "./routes/postgress/bobbin_color.routes.js"
import fiberColorRoutes from "./routes/postgress/fiber_color.routes.js"
import colMaterialCodeRoutes from "./routes/postgress/col_material_code.routes.js"
import bobbinTypeRoutes from "./routes/postgress/bobbin_type.routes.js"
import ptEntryRoutes from "./routes/postgress/pt_entry.routes.js"
import materialMasterRoutes from "./routes/postgress/material_master.route.js"
import pvEntryRoutes from "./routes/postgress/pv_entry.routes.js"
import qcUserRoutes from "./routes/postgress/qc_user.routes.js"
import d2ChamberRoutes from "./routes/postgress/d2_chamber.routes.js"
import d2IssueRoutes from "./routes/postgress/d2_issue.routes.js"
import d2GasRoutes from "./routes/postgress/d2_gas.routes.js"
import d2ReceivingRoutes from "./routes/postgress/d2_receiving.routes.js"
import h2ChamberRoutes from "./routes/postgress/h2_chamber.routes.js"
import h2AgeingRoutes from "./routes/postgress/h2_ageing.routes.js"
import qcGradeRoutes from "./routes/postgress/qc_grade.routes.js"
import qcEntryRoutes from "./routes/postgress/qc_entry.routes.js"
import adminUserRoutes from "./routes/postgress/admin_user.routes.js";
import meRoutes from "./routes/postgress/me.routes.js";
import adminPermissionsRoutes from "./routes/postgress/admin_permissions.routes.js";
import adminRoleDeptPermissionsRoutes from "./routes/postgress/admin_role_dept_permissions.routes.js";
import adminDrawMgmtRoutes from "./routes/postgress/admin_draw_management.routes.js"
import adminShiftRoutes from "./routes/postgress/admin_shift.routes.js"
import adminGradeRoutes from "./routes/postgress/admin_grade.routes.js"
import ptMachineLogRoutes from "./routes/postgress/pt_machine_log.routes.js"
import qcOutRoutes from "./routes/postgress/qc_out.routes.js"
import fgRoutes from "./routes/postgress/fg.routes.js"
import adminTrayRoutes from "./routes/postgress/admin_tray.routes.js"
import modulaRoutes from "./routes/postgress/modula.routes.js"
import complaintRoutes from "./routes/postgress/complaint.routes.js"
import adminCustomerRoutes from "./routes/postgress/admin_customer.routes.js"
import orderRoutes from "./routes/postgress/order.routes.js"
import packingRoutes from "./routes/postgress/packing.routes.js"
import drawShiftPlanRoutes from "./routes/postgress/draw_shift_plan.routes.js"
import drawTimelossEntryRoutes from "./routes/postgress/draw_timeloss_entry.routes.js"
import drawShiftReportRoutes from "./routes/postgress/draw_shift_report.routes.js"
import colouringRoutes from "./routes/postgress/colouring.routes.js"
import rewindingRoutes from "./routes/postgress/rewinding.routes.js"
import breakAnalysisRoutes from "./routes/postgress/break_analysis.routes.js"
import drawReportsRoutes from "./routes/postgress/draw_reports.routes.js"
import tempEntryRoutes from "./routes/postgress/temp_entry.routes.js"
import tempCycleEntryRoutes from "./routes/postgress/temp_cycle_entry.routes.js"
import trhEntryRoutes from "./routes/postgress/trh_entry.routes.js"
import hthaEntryRoutes from "./routes/postgress/htha_entry.routes.js"
import waterImmersionRoutes from "./routes/postgress/water_immersion.routes.js"
import acceleratedAgeingRoutes from "./routes/postgress/accelerated_ageing.routes.js"
import hotWaterEntryRoutes from "./routes/postgress/hot_water_entry.routes.js"
import dynamicFatigueRoutes from "./routes/postgress/dynamic_fatigue.routes.js"
import splicingRoutes from "./routes/postgress/splicing.routes.js"
import ptReportsRoutes from "./routes/postgress/pt_reports.routes.js"
import qualityReportsRoutes from "./routes/postgress/quality_reports.routes.js"
import adminMaterialProcessRoutes from "./routes/postgress/admin_material_process.routes.js"
import specRoutes from "./routes/postgress/spec.routes.js"
import customerAllocationRoutes from "./routes/postgress/customer_allocation.routes.js"
import gradeMandatoryRoutes from "./routes/postgress/grade_mandatory.routes.js"
import reportBuilderRoutes from "./routes/postgress/report_builder.routes.js"
import dynamicReportsRoutes from "./routes/postgress/dynamic_reports.routes.js"
import reportSectionsRoutes from "./routes/postgress/report_sections.routes.js"
import bomMasterRoutes from "./routes/postgress/bom_master.routes.js"
import processOrderRoutes from "./routes/postgress/process_order.routes.js"
import tcGenerationRoutes from "./routes/postgress/tc_generation.routes.js"
import fiberCutIndicationRoutes from "./routes/postgress/fiber_cut_indication.routes.js"
import fiberCutReasonsRoutes from "./routes/postgress/fiber_cut_reasons.routes.js"
import breakInstructionRoutes from "./routes/postgress/break_instruction.routes.js"
import preformVendorRoutes from "./routes/postgress/preform_vendor.routes.js"
import functionReportsRoutes from "./routes/postgress/function_reports.routes.js"
import mesConfigRoutes from "./routes/postgress/mes_config.routes.js"
import adminPtMachineRoutes from "./routes/postgress/admin_pt_machine.routes.js"
import adminRewMachineRoutes from "./routes/postgress/admin_rew_machine.routes.js"
import adminColorMachineRoutes from "./routes/postgress/admin_color_machine.routes.js"
import adminPtUserRoutes from "./routes/postgress/admin_pt_user.routes.js"
import adminQcUserRoutes from "./routes/postgress/admin_qc_user.routes.js"
import adminRewReasonRoutes from "./routes/postgress/admin_rew_reason.routes.js"
import adminRewMainReasonRoutes from "./routes/postgress/admin_rew_main_reason.routes.js"
import fgUserRoutes from "./routes/postgress/fg_user.routes.js"
import adminFgUserRoutes from "./routes/postgress/admin_fg_user.routes.js"
import qaUserRoutes from "./routes/postgress/qa_user.routes.js"
import adminQaUserRoutes from "./routes/postgress/admin_qa_user.routes.js"
import testingStandardRoutes from "./routes/postgress/testing_standard.routes.js"
import adminTestingStandardRoutes from "./routes/postgress/admin_testing_standard.routes.js"
import dispatchRoutes from "./routes/postgress/dispatch.routes.js"
import mailRoutes from "./routes/postgress/mail.routes.js"
import productionReportRoutes from "./routes/postgress/production_report.routes.js"
import materialStockRoutes from "./routes/postgress/material_stock.routes.js"
import adminOrderRoutes from "./routes/postgress/admin_order.routes.js"
import processOrderSyncRoutes from "./routes/postgress/process_order_sync.routes.js"
import sapTransactionPostRoutes from "./routes/postgress/sap_transaction_post.routes.js"
import reversalEntryRoutes from "./routes/postgress/reversal_entry.routes.js"
import releasedProdOrderRoutes from "./routes/postgress/released_prod_order.routes.js"
import inspectionLotUdRoutes from "./routes/postgress/inspection_lot_ud.routes.js"
import userDecisionRoutes from "./routes/postgress/user_decision.routes.js"
import preformTraceabilityRoutes from "./routes/postgress/preform_traceability.routes.js"
import bobbinStatusRoutes from "./routes/postgress/bobbin_status.routes.js"
import bobbinLabelRoutes from "./routes/postgress/bobbin_label.routes.js"
import boxLabelRoutes from "./routes/postgress/box_label.routes.js"
import stackLabelRoutes from "./routes/postgress/stack_label.routes.js"
import sapTransactionLogRoutes from "./routes/postgress/sap_transaction_log.routes.js"
import preformStockAddRoutes from "./routes/postgress/preform_stock_add.routes.js"
import fiberLockRoutes from "./routes/postgress/fiber_lock.routes.js"
import qcDataUpdateRoutes from "./routes/postgress/qc_data_update.routes.js"
import mbendSpecRoutes from "./routes/postgress/mbend_spec.routes.js"
import fiberDetailsRoutes from "./routes/postgress/fiber_details.routes.js"
import { startMaterialStockSchedular } from "./schedulars/material_stock.schedular.js";
import { startProcessOrderSchedular } from "./schedulars/process_order.schedular.js";
import { startTransactionPostSchedular } from "./schedulars/transaction_post.schedular.js";
import { startInspectionLotUdSchedular } from "./schedulars/inspection_lot_ud.schedular.js";
import { startSummaryReportSchedular } from "./schedulars/summary_report.schedular.js";
import { authMiddleware } from "./middleware/aut_middleware.js";
import drawSpecialRemarkRoutes from "./routes/postgress/draw_special_remark.routes.js";

// Routes under /api that do NOT require a JWT. Everything else under /api does.
// Paths are relative to /api. ":param" matches one path segment.
const PUBLIC_API_ROUTES = [
  { method: "POST", path: "/login" },
  // Auto / SAP sync endpoints (also run by the schedulers in ./schedulars)
  { method: "POST", path: "/syncpreform" },
  { method: "POST", path: "/material-stock/sync" },
  { method: "POST", path: "/process-order/sync" },
  { method: "POST", path: "/sap-transaction/post" },
  { method: "POST", path: "/sap-transaction/post/:transactionId" },
  { method: "POST", path: "/sap/inspection-lot/ud" },
];

const toRouteRegex = (path) =>
  new RegExp("^" + path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:[A-Za-z_]+/g, "[^/]+") + "/?$", "i");

const PUBLIC_API_MATCHERS = PUBLIC_API_ROUTES.map((r) => ({ method: r.method, regex: toRouteRegex(r.path) }));

const requireAuthForApi = (req, res, next) => {
  if (req.method === "OPTIONS") return next();
  const isPublic = PUBLIC_API_MATCHERS.some((r) => r.method === req.method && r.regex.test(req.path));
  if (isPublic) return next();
  return authMiddleware(req, res, next);
};


const app = express();

app.use(cors())
app.use(express.json({ limit: "25mb" }));

// Require a JWT on every /api route except PUBLIC_API_ROUTES.
app.use("/api", requireAuthForApi);

app.use("/api", departmetRoutes)
app.use("/api",userRoutes)
app.use("/api", preformDataRoutes)
app.use("/api", preformAcceptRoutes)
app.use("/api", handleJoinRoutes)
app.use("/api", drawTowerRoutes)
app.use("/api", dashboardDrawRoutes)
app.use("/api", dashboardPtRoutes)
app.use("/api", dashboardQcRoutes)
app.use("/api", dashboardFgRoutes)
app.use("/api", dashboardProcessRoutes)
app.use("/api", preformAllocationRoutes)
app.use("/api", drawEntryRoutes)
app.use("/api", shiftRoutes)
app.use("/api", drawUsersRoutes)
app.use("/api", windingObservationRoutes)
app.use("/api", drawFiberCutReasonRoutes)
app.use("/api", drawSpecialRemarkRoutes)
app.use("/api", ptMachineRoutes)
app.use("/api", ptUsersRoutes)
app.use("/api", ptAllocationRoutes)
app.use("/api", bobbinColorRoutes)
app.use("/api", fiberColorRoutes)
app.use("/api", colMaterialCodeRoutes)
app.use("/api", bobbinTypeRoutes)
app.use("/api", ptEntryRoutes)
app.use("/api", materialMasterRoutes)
app.use("/api", pvEntryRoutes)
app.use("/api", qcUserRoutes)
app.use("/api", d2ChamberRoutes)
app.use("/api", d2IssueRoutes)
app.use("/api", d2GasRoutes)
app.use("/api", d2ReceivingRoutes)
app.use("/api", h2ChamberRoutes)
app.use("/api", h2AgeingRoutes)
app.use("/api", qcGradeRoutes)
app.use("/api", qcEntryRoutes)
app.use("/api", adminUserRoutes)
app.use("/api", meRoutes)
app.use("/api", adminPermissionsRoutes)
app.use("/api", adminRoleDeptPermissionsRoutes)
app.use("/api", adminDrawMgmtRoutes)
app.use("/api", adminShiftRoutes)
app.use("/api", adminGradeRoutes)
app.use("/api", ptMachineLogRoutes)
app.use("/api", qcOutRoutes)
app.use("/api", fgRoutes)
app.use("/api", adminTrayRoutes)
app.use("/api", modulaRoutes)
app.use("/api", complaintRoutes)
app.use("/api", adminCustomerRoutes)
app.use("/api", orderRoutes)
app.use("/api", packingRoutes)
app.use("/api", drawShiftPlanRoutes)
app.use("/api", drawTimelossEntryRoutes)
app.use("/api", drawShiftReportRoutes)
app.use("/api", colouringRoutes)
app.use("/api", rewindingRoutes)
app.use("/api", breakAnalysisRoutes)
app.use("/api", drawReportsRoutes)
app.use("/api", tempEntryRoutes)
app.use("/api", tempCycleEntryRoutes)
app.use("/api", trhEntryRoutes)
app.use("/api", hthaEntryRoutes)
app.use("/api", waterImmersionRoutes)
app.use("/api", acceleratedAgeingRoutes)
app.use("/api", hotWaterEntryRoutes)
app.use("/api", dynamicFatigueRoutes)
app.use("/api", splicingRoutes)
app.use("/api", ptReportsRoutes)
app.use("/api", qualityReportsRoutes)
app.use("/api", adminMaterialProcessRoutes)
app.use("/api", specRoutes)
app.use("/api", customerAllocationRoutes)
app.use("/api", gradeMandatoryRoutes)
app.use("/api/report-builder", reportBuilderRoutes)
app.use("/api/report-builder", reportSectionsRoutes)
app.use("/api/dynamic-reports", dynamicReportsRoutes)
app.use("/api/admin/bom", bomMasterRoutes)
app.use("/api/admin/process-orders", processOrderRoutes)
app.use("/api/tc", tcGenerationRoutes)
app.use("/api", fiberCutIndicationRoutes)
app.use("/api", fiberCutReasonsRoutes)
app.use("/api", breakInstructionRoutes)
app.use("/api", preformVendorRoutes)
app.use("/api/function-reports", functionReportsRoutes)
app.use("/api", mesConfigRoutes)
app.use("/api", adminPtMachineRoutes)
app.use("/api", adminRewMachineRoutes)
app.use("/api", adminColorMachineRoutes)
app.use("/api", adminPtUserRoutes)
app.use("/api", adminQcUserRoutes)
app.use("/api", adminRewReasonRoutes)
app.use("/api", adminRewMainReasonRoutes)
app.use("/api", fgUserRoutes)
app.use("/api", adminFgUserRoutes)
app.use("/api", qaUserRoutes)
app.use("/api", adminQaUserRoutes)
app.use("/api", testingStandardRoutes)
app.use("/api", adminTestingStandardRoutes)
app.use("/api", dispatchRoutes)
app.use("/api", mailRoutes)
app.use("/api", productionReportRoutes)
app.use("/api", materialStockRoutes)
app.use("/api/admin", adminOrderRoutes)
app.use("/api", processOrderSyncRoutes)
app.use("/api", sapTransactionPostRoutes)
app.use("/api", reversalEntryRoutes)
app.use("/api", releasedProdOrderRoutes)
app.use("/api", inspectionLotUdRoutes)
app.use("/api", userDecisionRoutes)
app.use("/api", preformTraceabilityRoutes)
app.use("/api", bobbinStatusRoutes)
app.use("/api", bobbinLabelRoutes)
app.use("/api", boxLabelRoutes)
app.use("/api", stackLabelRoutes)
app.use("/api", sapTransactionLogRoutes)
app.use("/api", preformStockAddRoutes)
app.use("/api", fiberLockRoutes)
app.use("/api", qcDataUpdateRoutes)
app.use("/api", mbendSpecRoutes)
app.use("/api", fiberDetailsRoutes)

app.use("/api", towerDataRoutes)

app.use("/dt1", testRoutes)
app.use("/dt2", test2Routes)
app.use("/dt3", test3Routes)
app.use("/dt4", test4Routes)



// Start Schedulers
//startMailSchedular();
//startMaterialStockSchedular();
//startProcessOrderSchedular();
//startTransactionPostSchedular();
//startInspectionLotUdSchedular();
startSummaryReportSchedular();

export default app