import { Router } from 'express';
import { signalService } from '../services/signal-service';

const router = Router();

router.get('/', async (req, res) => {
  if (!signalService.enabled()) {
    res.status(404).json({ error: 'Signal tracking is off (SIGNAL_GRAPHQL_URL is not set)' });
    return;
  }
  try {
    res.json(await signalService.getSummary());
  } catch (error) {
    console.error('Failed to fetch signals:', error);
    res.status(500).json({ error: 'Failed to fetch signals' });
  }
});

export default router;
