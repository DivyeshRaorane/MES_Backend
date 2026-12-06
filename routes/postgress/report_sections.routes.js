import express from 'express';
import {
    getAllSectionsC,
    getReportSectionsC,
    updateReportSectionsC
} from '../../controller/postgres/report_builder/report_sections.controller.js';
import { requireRole } from '../../middleware/aut_middleware.js';

const router = express.Router();

// Section management is part of the admin Report Builder
const adminOnly = requireRole('admin');

// GET all active sections (for admin UI multi-select dropdown)
router.get('/sections', adminOnly, getAllSectionsC);

// GET sections mapped to a specific report
router.get('/reports/:reportId/sections', adminOnly, getReportSectionsC);

// UPDATE section mappings for a report
router.put('/reports/:reportId/sections', adminOnly, updateReportSectionsC);

export default router;
