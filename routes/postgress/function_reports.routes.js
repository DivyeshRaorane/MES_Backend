import express from 'express';
import {
    getAvailableFunctionsC,
    getFunctionParamsC,
    getAllReportsC,
    getReportByIdC,
    createReportC,
    updateReportC,
    toggleReportStatusC,
    deleteReportC,
    getUserReportsC,
    executeReportC,
    exportExcelC,
    exportCsvC,
    getSectionsC,
    getCompatibleFunctionsC
} from '../../controller/postgres/function_reports/function_reports.controller.js';
import { requireRole } from '../../middleware/aut_middleware.js';

const router = express.Router();

// JWT is verified globally in app.js. Report visibility for users is decided
// by section permissions (services/permission/report_section_access.js).
const adminOnly = requireRole('admin');

// ─── Discovery (READ-ONLY from pg_proc) — admin report builder only ─────────
router.get('/available-functions', adminOnly, getAvailableFunctionsC);
router.get('/function-params/:schemaName/:functionName', adminOnly, getFunctionParamsC);
router.get('/compatible-functions', adminOnly, getCompatibleFunctionsC);

// ─── Sections ────────────────────────────────────────────────────────────────
router.get('/sections', getSectionsC);

// ─── User-facing reports (filtered by section permission) ───────────────────
router.get('/user/reports', getUserReportsC);

// ─── Execution & Export (section permission checked in the service) ─────────
router.post('/:id/execute', executeReportC);
router.post('/:id/export/excel', exportExcelC);
router.post('/:id/export/csv', exportCsvC);

// ─── Admin CRUD ──────────────────────────────────────────────────────────────
router.get('/', adminOnly, getAllReportsC);
router.post('/', adminOnly, createReportC);
router.get('/:id', getReportByIdC);              // also used by the viewer: section-checked in the controller
router.put('/:id', adminOnly, updateReportC);
router.patch('/:id/toggle-status', adminOnly, toggleReportStatusC);
router.delete('/:id', adminOnly, deleteReportC);

export default router;
