import { getDrawSummaryS } from '../../../services/dashboard/dashboard_draw_summary.service.js';

export const getDrawSummaryC = async (req, res) => {
  try {
    const { date } = req.query;  // optional ?date=YYYY-MM-DD
    const data = await getDrawSummaryS(date || null);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('Draw Summary Dashboard Error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to load draw summary' });
  }
};
