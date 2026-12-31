import express from 'express';
import { getTestingStandardsC } from '../../controller/postgres/testing_standard/testing_standard.controller.js';

const router = express.Router();

// Any logged-in user (JWT is checked globally in app.js).
router.get('/testing-standards', getTestingStandardsC);

export default router;
