import express from 'express';
import { createDrawTimelossEntryC, getDrawTimelossC } from '../../controller/postgres/draw_timeloss_entry/draw_timeloss_entry.controller.js';

const router = express.Router();

router.post('/drawtimelossentry', createDrawTimelossEntryC);
router.get('/drawtimelossentry', getDrawTimelossC);

export default router;
