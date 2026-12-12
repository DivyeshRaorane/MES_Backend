import { getRewRejectionS, getFailRejectionS } from '../../../services/dashboard/dashboard_rew_rejection.service.js';

export const getRewRejectionC = async (req, res) => {
  try {
    const { from, to } = req.query; // optional ?from=YYYY-MM-DD&to=YYYY-MM-DD
    const data = await getRewRejectionS(from || null, to || null);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('REW Rejection Dashboard Error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to load REW rejection' });
  }
};

export const getFailRejectionC = async (req, res) => {
  try {
    const { from, to } = req.query; // optional ?from=YYYY-MM-DD&to=YYYY-MM-DD
    const data = await getFailRejectionS(from || null, to || null);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('FAIL Rejection Dashboard Error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to load FAIL rejection' });
  }
};
