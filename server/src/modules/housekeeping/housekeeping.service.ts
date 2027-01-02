import type { PrismaClient } from '@prisma/client';
import { sequenceService, extractTrailingSequenceNumber } from '../../common/sequence.service';
import { AppError } from '../../common/errors';

export function createHousekeepingService({ prisma }: { prisma: PrismaClient }) {
  // ── Zones ─────────────────────────────
  async function listZones(companyId: string, propertyId?: string) {
    return prisma.housekeepingZone.findMany({
      where: { companyId, ...(propertyId && { propertyId }), isActive: true },
      include: { property: { select: { id: true, name: true } } },
      orderBy: { name: 'asc' },
    });
  }

  async function createZone(companyId: string, data: any) {
    return prisma.housekeepingZone.create({ data: { ...data, companyId } });
  }

  // ── Schedules ─────────────────────────
  async function listSchedules(companyId: string, params: any) {
    const where: any = { companyId };
    if (params.propertyId) where.propertyId = params.propertyId;
    if (params.status) where.status = params.status;
    return prisma.cleaningSchedule.findMany({
      where,
      include: {
        zone: { select: { id: true, name: true, zoneType: true } },
        property: { select: { id: true, name: true } },
        assignedTo: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
      },
      orderBy: { name: 'asc' },
    });
  }

  async function createSchedule(companyId: string, data: any) {
    const schedule = await prisma.cleaningSchedule.create({
      data: { ...data, companyId },
      include: { zone: { select: { id: true, name: true } } },
    });

    // Auto-create task for today if the schedule matches today
    try {
      const today = new Date();
      const todayStr = today.toISOString().split('T')[0];
      const dayOfWeek = today.getDay();
      const dayOfMonth = today.getDate();

      let shouldCreate = false;
      switch (schedule.frequencyType) {
        case 'daily':
          shouldCreate = true;
          break;
        case 'weekly':
          shouldCreate = Array.isArray(schedule.daysOfWeek) && (schedule.daysOfWeek as number[]).includes(dayOfWeek);
          break;
        case 'monthly':
          shouldCreate = dayOfMonth === 1;
          break;
      }

      if (shouldCreate && schedule.status === 'active') {
        const existing = await prisma.cleaningTask.findFirst({
          where: { scheduleId: schedule.id, taskDate: new Date(todayStr) },
        });
        if (!existing) {
          await prisma.cleaningTask.create({
            data: {
              companyId,
              propertyId: schedule.propertyId,
              scheduleId: schedule.id,
              zoneId: schedule.zoneId,
              assignedToId: schedule.assignedToId,
              taskDate: new Date(todayStr),
              scheduledTime: schedule.scheduledTime || '08:00',
              status: 'pending',
            },
          });
        }
      }
    } catch { /* best-effort task creation */ }

    return schedule;
  }

  // ── Tasks ─────────────────────────────
  async function listTasks(companyId: string, params: any) {
    const { propertyId, date, assignedTo, status, page = 1, limit = 50 } = params;
    const where: any = { companyId };
    if (propertyId) where.propertyId = propertyId;
    if (date) where.taskDate = new Date(date);
    if (assignedTo) where.assignedToId = assignedTo;
    if (status) where.status = status;

    const [data, total] = await Promise.all([
      prisma.cleaningTask.findMany({
        where,
        include: {
          zone: { select: { id: true, name: true, zoneType: true, floor: true } },
          property: { select: { id: true, name: true } },
          schedule: { select: { id: true, name: true, cleaningType: true, checklist: true } },
          assignedTo: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
        },
        orderBy: [{ scheduledTime: 'asc' }, { createdAt: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.cleaningTask.count({ where }),
    ]);

    return { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async function generateTodayTasks(companyId: string, propertyId?: string) {
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];
    const dayOfWeek = today.getDay();
    const dayOfMonth = today.getDate();

    const where: any = { companyId, status: 'active' };
    if (propertyId) where.propertyId = propertyId;

    const schedules = await prisma.cleaningSchedule.findMany({ where });

    let created = 0;
    for (const sched of schedules) {
      let shouldCreate = false;
      switch (sched.frequencyType) {
        case 'daily':
          shouldCreate = true;
          break;
        case 'weekly':
          shouldCreate = Array.isArray(sched.daysOfWeek) && (sched.daysOfWeek as number[]).includes(dayOfWeek);
          break;
        case 'monthly':
          shouldCreate = dayOfMonth === 1;
          break;
      }

      if (!shouldCreate) continue;

      const existing = await prisma.cleaningTask.findFirst({
        where: { scheduleId: sched.id, taskDate: new Date(todayStr) },
      });
      if (existing) continue;

      await prisma.cleaningTask.create({
        data: {
          companyId: sched.companyId,
          propertyId: sched.propertyId,
          scheduleId: sched.id,
          zoneId: sched.zoneId,
          assignedToId: sched.assignedToId,
          taskDate: new Date(todayStr),
          scheduledTime: sched.scheduledTime || '08:00',
          status: 'pending',
        },
      });
      created++;
    }

    return { created, date: todayStr };
  }

  async function createTask(companyId: string, data: any) {
    const todayStr = new Date().toISOString().split('T')[0];
    return prisma.cleaningTask.create({
      data: {
        companyId,
        propertyId: data.propertyId,
        zoneId: data.zoneId,
        scheduleId: data.scheduleId || null,
        assignedToId: data.assignedToId || null,
        taskDate: data.taskDate ? new Date(data.taskDate) : new Date(todayStr),
        scheduledTime: data.scheduledTime || '08:00',
        status: data.status || 'pending',
        notes: data.notes || null,
      },
      include: {
        zone: { select: { id: true, name: true, zoneType: true, floor: true } },
        property: { select: { id: true, name: true } },
        schedule: { select: { id: true, name: true } },
        assignedTo: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
      },
    });
  }

  async function startTask(_companyId: string, taskId: string) {
    return prisma.cleaningTask.update({
      where: { id: taskId },
      data: { status: 'in_progress', startedAt: new Date() },
    });
  }

  async function completeTask(_companyId: string, taskId: string, data: any) {
    return prisma.cleaningTask.update({
      where: { id: taskId },
      data: {
        status: 'completed', completedAt: new Date(),
        checklistResults: data.checklistResults ?? [],
        notes: data.notes, qualityScore: data.qualityScore,
        photos: data.photos ?? [],
      },
    });
  }

  // ── Inspections ───────────────────────
  async function listInspections(companyId: string, params: any) {
    const where: any = { companyId };
    if (params.propertyId) where.propertyId = params.propertyId;
    return prisma.housekeepingInspection.findMany({
      where,
      include: {
        zone: { select: { id: true, name: true } },
        property: { select: { id: true, name: true } },
        inspectedBy: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
      },
      orderBy: { inspectionDate: 'desc' },
      take: 50,
    });
  }

  async function createInspection(companyId: string, userId: string, data: any) {
    const inspection = await prisma.housekeepingInspection.create({
      data: { ...data, companyId, inspectedById: userId, inspectionDate: new Date(data.inspectionDate) },
    });

    // Gap 8: Auto-create maintenance ticket when action is required
    if (data.actionRequired && Array.isArray(data.issuesFound) && data.issuesFound.length > 0) {
      try {
        const zone = data.zoneId
          ? await prisma.housekeepingZone.findUnique({ where: { id: data.zoneId }, select: { name: true } })
          : null;
        const zoneName = zone?.name || 'Unknown zone';

        // Generate ticket number atomically
        const year = new Date().getFullYear();
        const prefix = `MNT-${year}-`;
        const ticketNumber = await sequenceService.nextFormatted(companyId, `maintenance_ticket_hk:${year}`, {
          prefix,
          padLength: 5,
          db: prisma,
          seedFloor: async () => {
            const [lastByNum, lastByCreated] = await Promise.all([
              prisma.maintenanceTicket.findFirst({
                where: { companyId, ticketNumber: { startsWith: prefix } },
                orderBy: { ticketNumber: 'desc' },
                select: { ticketNumber: true },
              }),
              prisma.maintenanceTicket.findFirst({
                where: { companyId, ticketNumber: { startsWith: prefix } },
                orderBy: { createdAt: 'desc' },
                select: { ticketNumber: true },
              }),
            ]);
            return Math.max(
              extractTrailingSequenceNumber(lastByNum?.ticketNumber, prefix),
              extractTrailingSequenceNumber(lastByCreated?.ticketNumber, prefix),
            );
          },
        });

        const category = await prisma.maintenanceCategory.findFirst({
          where: { companyId, name: 'General' },
        }) || await prisma.maintenanceCategory.findFirst({ where: { companyId } });
        if (!category) throw AppError.validation('No maintenance category configured for this company');

        const ticket = await prisma.maintenanceTicket.create({
          data: {
            companyId,
            propertyId: data.propertyId,
            categoryId: category.id,
            ticketNumber,
            title: `Housekeeping issue — ${zoneName}`,
            description: `Issues found during inspection:\n${data.issuesFound.join('\n')}`,
            source: 'inspection',
            priority: 'medium',
            status: 'open',
            reportedByUserId: userId,
          },
        });

        // Link ticket to inspection
        await prisma.housekeepingInspection.update({
          where: { id: inspection.id },
          data: { ticketId: ticket.id },
        });
      } catch { /* ticket creation is best-effort */ }
    }

    return inspection;
  }

  // ── Stats ─────────────────────────────
  async function getStats(companyId: string, params: any) {
    const today = new Date().toISOString().split('T')[0];
    const where: any = { companyId };
    if (params.propertyId) where.propertyId = params.propertyId;

    const todayTasks = await prisma.cleaningTask.findMany({
      where: { ...where, taskDate: new Date(today) },
    });

    const total = todayTasks.length;
    const completed = todayTasks.filter((t) => t.status === 'completed').length;
    const inProgress = todayTasks.filter((t) => t.status === 'in_progress').length;
    const pending = todayTasks.filter((t) => t.status === 'pending').length;
    const missed = todayTasks.filter((t) => t.status === 'missed').length;

    const zones = await prisma.housekeepingZone.count({ where: { ...where, isActive: true } });
    const schedules = await prisma.cleaningSchedule.count({ where: { ...where, status: 'active' } });

    return {
      today: { total, completed, inProgress, pending, missed, completionRate: total > 0 ? Math.round((completed / total) * 100) : 0 },
      zones, schedules,
    };
  }

  return {
    listZones, createZone,
    listSchedules, createSchedule,
    listTasks, startTask, completeTask,
    generateTodayTasks, createTask,
    listInspections, createInspection,
    getStats,
  };
}
