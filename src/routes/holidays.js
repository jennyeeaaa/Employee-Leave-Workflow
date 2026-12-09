import express from 'express';
import { getPhHolidays } from '../services/holidays.js';
const router = express.Router();

router.get('/', async (req, res, next) => {
  const year = Number(req.query.year || new Date().getFullYear());
  try {
    const holidays = await getPhHolidays(year);
    res.json({ country: 'PH', year, holidays, source: 'Nager.Date' });
  } catch (error) { next(error); }
});

export default router;
