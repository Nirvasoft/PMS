import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { asyncHandler } from '../../middleware';
import { param, parsePagination } from '../../common/http/requestHelpers';
import { validateRequest } from '../../middleware/validateRequest';
import { createInventoryService } from './inventory.service';
import {
  createStoreSchema, updateStoreSchema, createItemSchema, updateItemSchema,
  receiveStockSchema, issueStockSchema, transferStockSchema, adjustStockSchema,
} from './inventory.schema';

export function inventoryRoutes(prisma: PrismaClient) {
  const svc = createInventoryService({ prisma });

  // ── Stores ──────────────────────────
  const storesRouter = Router();
  storesRouter.get('/', asyncHandler(async (req, res) => {
    const data = await svc.listStores(req.user!.companyId, req.query.propertyId as string);
    res.json({ success: true, data });
  }));
  storesRouter.post('/', validateRequest(createStoreSchema), asyncHandler(async (req, res) => {
    const data = await svc.createStore(req.user!.companyId, req.body);
    res.status(201).json({ success: true, data });
  }));
  storesRouter.put('/:id', validateRequest(updateStoreSchema), asyncHandler(async (req, res) => {
    const data = await svc.updateStore(req.user!.companyId, param(req, 'id'), req.body);
    res.json({ success: true, data });
  }));

  // ── Items ───────────────────────────
  const itemsRouter = Router();
  itemsRouter.get('/', asyncHandler(async (req, res) => {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>, { defaultLimit: 20 });
    const result = await svc.listItems(req.user!.companyId, {
      search: req.query.search, category: req.query.category,
      lowStock: req.query.lowStock,
      propertyId: req.query.propertyId as string | undefined,
      page, limit,
    });
    res.json({ success: true, ...result });
  }));
  itemsRouter.get('/:id', asyncHandler(async (req, res) => {
    const data = await svc.getItemById(req.user!.companyId, param(req, 'id'));
    if (!data) return res.status(404).json({ success: false, error: 'Item not found' });
    res.json({ success: true, data });
  }));
  itemsRouter.post('/', validateRequest(createItemSchema), asyncHandler(async (req, res) => {
    const data = await svc.createItem(req.user!.companyId, req.body);
    res.status(201).json({ success: true, data });
  }));
  itemsRouter.put('/:id', validateRequest(updateItemSchema), asyncHandler(async (req, res) => {
    const data = await svc.updateItem(req.user!.companyId, param(req, 'id'), req.body);
    res.json({ success: true, data });
  }));

  // ── Stock Levels ────────────────────
  const stockRouter = Router();
  stockRouter.get('/', asyncHandler(async (req, res) => {
    const data = await svc.getStockLevels(req.user!.companyId, {
      storeId: req.query.storeId, itemId: req.query.itemId, lowStock: req.query.lowStock,
      propertyId: req.query.propertyId as string | undefined,
    });
    res.json({ success: true, data });
  }));

  // ── Movements ───────────────────────
  const movementsRouter = Router();
  movementsRouter.get('/', asyncHandler(async (req, res) => {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>, { defaultLimit: 50 });
    const result = await svc.listMovements(req.user!.companyId, {
      itemId: req.query.itemId, storeId: req.query.storeId,
      movementType: req.query.movementType,
      propertyId: req.query.propertyId as string | undefined,
      page, limit,
    });
    res.json({ success: true, ...result });
  }));
  movementsRouter.post('/receive', validateRequest(receiveStockSchema), asyncHandler(async (req, res) => {
    const data = await svc.receiveStock(req.user!.companyId, req.user!.sub, req.body);
    res.status(201).json({ success: true, data });
  }));
  movementsRouter.post('/issue', validateRequest(issueStockSchema), asyncHandler(async (req, res) => {
    const data = await svc.issueStock(req.user!.companyId, req.user!.sub, req.body);
    res.status(201).json({ success: true, data });
  }));
  movementsRouter.post('/transfer', validateRequest(transferStockSchema), asyncHandler(async (req, res) => {
    const data = await svc.transferStock(req.user!.companyId, req.user!.sub, req.body);
    res.status(201).json({ success: true, data });
  }));
  movementsRouter.post('/adjust', validateRequest(adjustStockSchema), asyncHandler(async (req, res) => {
    const data = await svc.adjustStock(req.user!.companyId, req.user!.sub, req.body);
    res.status(201).json({ success: true, data });
  }));

  // ── Stats ───────────────────────────
  const statsRouter = Router();
  statsRouter.get('/', asyncHandler(async (req, res) => {
    const data = await svc.getStats(req.user!.companyId, req.query.propertyId as string | undefined);
    res.json({ success: true, data });
  }));

  // ── Purchase Requisitions ─────────
  const prRouter = Router();
  prRouter.get('/', asyncHandler(async (req, res) => {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>, { defaultLimit: 20 });
    const result = await svc.listPurchaseRequisitions(req.user!.companyId, {
      status: req.query.status,
      propertyId: req.query.propertyId as string | undefined,
      page, limit,
    });
    res.json({ success: true, ...result });
  }));
  prRouter.post('/:id/submit', asyncHandler(async (req, res) => {
    const data = await svc.submitPurchaseRequisition(req.user!.companyId, param(req, 'id'));
    res.json({ success: true, data });
  }));
  prRouter.post('/:id/approve', asyncHandler(async (req, res) => {
    const data = await svc.approvePurchaseRequisition(req.user!.companyId, param(req, 'id'), req.user!.sub);
    res.json({ success: true, data });
  }));
  prRouter.post('/:id/reject', asyncHandler(async (req, res) => {
    const data = await svc.rejectPurchaseRequisition(req.user!.companyId, param(req, 'id'), req.user!.sub);
    res.json({ success: true, data });
  }));

  return { storesRouter, itemsRouter, stockRouter, movementsRouter, statsRouter, prRouter };
}
