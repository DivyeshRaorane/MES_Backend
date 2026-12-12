import { getDrawSummaryS } from '../../../services/dashboard/dashboard_draw_summary.service.js';

export const getDrawSummaryC = async (req, res) => {
  try {
    // optional ?from=YYYY-MM-DD&to=YYYY-MM-DD (range) or legacy ?date=YYYY-MM-DD (single day)
    const { from, to, date } = req.query;
    const f = from || date || null;
    const t = to || date || null;
    const data = await getDrawSummaryS(f, t);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('Draw Summary Dashboard Error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to load draw summary' });
  }
};
