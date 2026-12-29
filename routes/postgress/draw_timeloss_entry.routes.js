import express from 'express';
import { createDrawTimelossEntryC, getDrawTimelossC, updateDrawTimelossEntryC } from '../../controller/postgres/draw_timeloss_entry/draw_timeloss_entry.controller.js';

const router = express.Router();

router.post('/drawtimelossentry', createDrawTimelossEntryC);
router.put('/drawtimelossentry', updateDrawTimelossEntryC);
router.get('/drawtimelossentry', getDrawTimelossC);

export default router;
