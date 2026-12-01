import express from 'express';
import { getMyPermissionsC, getMeC } from '../../controller/postgres/me.controller.js';

const router = express.Router();

// JWT is verified globally by requireAuthForApi in app.js.
// Anyone authenticated may read their own permission context.
router.get('/me/permissions', getMyPermissionsC);
router.get('/me', getMeC);

export default router;
