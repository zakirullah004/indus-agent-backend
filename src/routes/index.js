/**
 * Central API Router
 */
import { Router } from 'express';
import healthRoutes from './healthRoutes.js';
import chatRoutes from './chatRoutes.js';
import visitorRoutes from './visitorRoutes.js';
import conversationRoutes from './conversationRoutes.js';

const router = Router();

router.use('/health', healthRoutes);
router.use('/chat', chatRoutes);
router.use('/visitors', visitorRoutes);
router.use('/conversations', conversationRoutes);

export default router;
