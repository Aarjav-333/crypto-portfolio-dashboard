import { Router } from 'express';
import { config } from '../config/env.js';
import { chatRequestSchema, handleChat } from '../services/assistant.service.js';
import { asyncHandler } from '../utils/errors.js';

export const chatRouter = Router();

chatRouter.post(
  '/',
  asyncHandler(async (req, res) => res.json(await handleChat(config.demoUserId, chatRequestSchema.parse(req.body)))),
);
