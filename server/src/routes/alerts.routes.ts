import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config/env.js';
import { alertsRepo } from '../repositories/alerts.repo.js';
import { createAlert, createAlertSchema, listAlerts } from '../services/alerts.service.js';
import { AppError, asyncHandler } from '../utils/errors.js';

export const alertsRouter = Router();
const userId = config.demoUserId;
const idParam = z.coerce.number().int().positive();

alertsRouter.get('/', asyncHandler(async (_req, res) => res.json({ alerts: await listAlerts(userId) })));

alertsRouter.post(
  '/',
  asyncHandler(async (req, res) => res.status(201).json(await createAlert(userId, createAlertSchema.parse(req.body)))),
);

alertsRouter.post(
  '/:id/dismiss',
  asyncHandler(async (req, res) => {
    if (!(await alertsRepo.setStatus(userId, idParam.parse(req.params.id), 'dismissed'))) throw new AppError(404, 'Alert not found');
    res.status(204).end();
  }),
);

alertsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    if (!(await alertsRepo.remove(userId, idParam.parse(req.params.id)))) throw new AppError(404, 'Alert not found');
    res.status(204).end();
  }),
);
