import { Router } from 'express';
import { anciaoController } from '../controllers/anciaoController.js';
import { requireAdmin } from '../middleware/authorizationHelper.js';

const router = Router();

router.get('/', anciaoController.list.bind(anciaoController));
router.post('/', requireAdmin(), anciaoController.create.bind(anciaoController));
router.put('/:id', requireAdmin(), anciaoController.update.bind(anciaoController));
router.delete('/:id', requireAdmin(), anciaoController.delete.bind(anciaoController));

export default router;
