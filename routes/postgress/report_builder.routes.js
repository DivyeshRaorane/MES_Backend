import express from 'express';
import {
    getTablesC, getTableColumnsC, getTableRelationshipsC,
    getAllReportsC, getReportByIdC, createReportC, updateReportC, deleteReportC, duplicateReportC,
    previewReportC, generateSqlC, executeReportC, previewTableC,
    getReportPermissionsC, updateReportPermissionsC, getRolesC, getUsersC
} from '../../controller/postgres/report_builder/report_builder.controller.js';
import { requireRole } from '../../middleware/aut_middleware.js';

const router = express.Router();

// Every request here is already authenticated (JWT) by requireAuthForApi in app.js.
// Report Builder is an admin tool, so all endpoints require role=admin, EXCEPT
// GET /reports/:id, which the user-facing ReportViewer calls to load a report's
// definition (heading, columns, filters). Running a report is handled
// separately by /api/dynamic-reports.
const adminOnly = requireRole('admin');

// Database Discovery
router.get('/tables', adminOnly, getTablesC);
router.get('/tables/:tableName/columns', adminOnly, getTableColumnsC);
router.get('/tables/:tableName/relationships', adminOnly, getTableRelationshipsC);

// Roles & Users (for permissions UI)
router.get('/roles', adminOnly, getRolesC);
router.get('/users', adminOnly, getUsersC);

// Preview & SQL Generation (MUST be before /reports/:id to avoid :id matching "preview"/"sql")
router.post('/reports/preview', adminOnly, previewReportC);
router.post('/reports/sql', adminOnly, generateSqlC);
router.post('/reports/preview-table', adminOnly, previewTableC);

// Report CRUD
router.get('/reports', adminOnly, getAllReportsC);
router.post('/reports', adminOnly, createReportC);
router.get('/reports/:id', getReportByIdC); // open to any logged-in user: needed by ReportViewer
router.put('/reports/:id', adminOnly, updateReportC);
router.delete('/reports/:id', adminOnly, deleteReportC);
router.post('/reports/:id/duplicate', adminOnly, duplicateReportC);
router.post('/reports/:id/execute', adminOnly, executeReportC);

// Permissions
router.get('/reports/:id/permissions', adminOnly, getReportPermissionsC);
router.put('/reports/:id/permissions', adminOnly, updateReportPermissionsC);

export default router;
