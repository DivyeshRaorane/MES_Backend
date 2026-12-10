import express from 'express';
import {
    getAllBreakInstructionsC,
    getBreakInstructionByIdC,
    createBreakInstructionC,
    updateBreakInstructionC,
    deleteBreakInstructionC
} from '../../controller/postgres/break_instruction/break_instruction.controller.js';
import { requireRole } from '../../middleware/aut_middleware.js';

const router = express.Router();

// Break Instruction reads
router.get('/break-instruction', getAllBreakInstructionsC);
router.get('/break-instruction/:id', getBreakInstructionByIdC);

// Admin write routes (JWT is checked globally in app.js; role must be admin).
router.post('/admin/breakinstructions', requireRole("admin"), createBreakInstructionC);
router.put('/admin/breakinstructions/:id', requireRole("admin"), updateBreakInstructionC);
router.delete('/admin/breakinstructions/:id', requireRole("admin"), deleteBreakInstructionC);

export default router;
