const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();
const WEEKDAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
// A shop may be visited on several days of the week, but only once on the same day.
const checkStops = (stops) => {
  const seen = new Set();
  for (const s of stops) {
    if (!s || !s.customerId) return 'Each stop needs a customer';
    const day = s.dayOfWeek || 'MONDAY';
    if (!WEEKDAYS.includes(day)) return 'dayOfWeek must be a weekday name such as MONDAY';
    if (seen.has(`${s.customerId}|${day}`)) return 'The same customer is listed twice on one day';
    seen.add(`${s.customerId}|${day}`);
  }
  return null;
};
const db = require('../database');
const requireRole = require('../middleware/requireRole');

router.use((req, res, next) => requireRole(req.method === 'GET' ? ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR', 'SALESMAN'] : ['ADMIN', 'ACCOUNTANT', 'SALESMAN'])(req, res, next));

const weekdayName = (date = new Date()) =>
  date.toLocaleDateString('en-US', { weekday: 'long' }).toUpperCase();

const mapPlan = (p) => ({
  id: p.id,
  plan_name: p.name,
  salesman_id: p.salesmanId,
  salesman_name: p.salesman?.name,
  start_date: p.startDate.toISOString().split('T')[0],
  end_date: p.endDate?.toISOString().split('T')[0],
  status: p.isActive ? 'ACTIVE' : 'INACTIVE',
  customer_count: p.items.length,
  customer_stops: p.items.map((item, idx) => ({
    id: item.id,
    customer_id: item.customerId,
    customer_name: item.customer?.name,
    address: item.customer?.address,
    latitude: item.customer?.latitude ? Number(item.customer.latitude) : null,
    longitude: item.customer?.longitude ? Number(item.customer.longitude) : null,
    geofence_radius: item.customer?.geofenceRadius || 100,
    visit_order: item.sequence || idx + 1,
    day_of_week: item.dayOfWeek,
  })),
});

// Get all journey/beat plans
router.get('/', async (req, res) => {
  try {
    const todayOnly = req.query.today === 'true';
    const dayFilter = todayOnly ? weekdayName() : null;

    const plans = await db.prisma.beatPlan.findMany({
      where: {
        ...(req.user.role === 'SALESMAN' ? { salesmanId: req.user.userId } : {}),
        ...(todayOnly ? { isActive: true } : {}),
      },
      orderBy: { createdAt: 'desc' },
      include: {
        salesman: { select: { id: true, name: true } },
        items: {
          where: dayFilter ? { dayOfWeek: dayFilter } : undefined,
          include: {
            customer: {
              select: {
                id: true,
                name: true,
                address: true,
                latitude: true,
                longitude: true,
                geofenceRadius: true,
              },
            },
          },
          orderBy: { sequence: 'asc' },
        },
      },
    });

    const result = plans.map(mapPlan).filter((plan) => plan.customer_count > 0 || !todayOnly);
    res.json(result);
  } catch (error) {
    console.error('Get journey plans error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get single plan
router.get('/:id', async (req, res) => {
  try {
    const plan = await db.prisma.beatPlan.findFirst({
      where: {
        id: req.params.id,
        ...(req.user.role === 'SALESMAN' ? { salesmanId: req.user.userId } : {}),
      },
      include: {
        salesman: { select: { id: true, name: true } },
        items: {
          include: {
            customer: {
              select: {
                id: true,
                name: true,
                address: true,
                latitude: true,
                longitude: true,
                geofenceRadius: true,
              },
            },
          },
          orderBy: { sequence: 'asc' },
        },
      },
    });

    if (!plan) {
      return res.status(404).json({ error: 'Journey plan not found' });
    }

    res.json(mapPlan(plan));
  } catch (error) {
    console.error('Get journey plan error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Create journey plan
// Takeover: a beat plan defines which customers a salesman's mobile app may access (customerScope), so plans are created and
// edited by the office only; a salesman may still re-sequence the stops of their own plan.
router.post('/', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const { name, salesmanId, startDate, endDate, customerStops = [] } = req.body || {};
    const ownerId = salesmanId;
    if (typeof name !== 'string' || !name.trim() || !ownerId || Number.isNaN(new Date(startDate).getTime()) || !Array.isArray(customerStops)) {
      return res.status(400).json({ error: 'name, salesmanId, startDate and customerStops[] are required', code: 'INVALID_JOURNEY_PLAN' });
    }
    const salesman = await db.prisma.user.findFirst({ where: { id: ownerId, role: 'SALESMAN', deletedAt: null }, select: { id: true } }).catch(() => null);
    if (!salesman) return res.status(400).json({ error: 'salesmanId must name an active salesman', code: 'INVALID_JOURNEY_PLAN' });
    const stopIds = [...new Set(customerStops.map((s) => s && s.customerId).filter(Boolean))];
    const stopsProblem = checkStops(customerStops);
    if (stopsProblem) return res.status(400).json({ error: stopsProblem, code: 'INVALID_JOURNEY_PLAN' });
    if (stopIds.length && (await db.prisma.customer.count({ where: { id: { in: stopIds }, deletedAt: null } })) !== stopIds.length) {
      return res.status(400).json({ error: 'Every stop must name an existing customer', code: 'INVALID_JOURNEY_PLAN' });
    }

    const plan = await db.prisma.beatPlan.create({
      data: {
        name,
        salesmanId: ownerId,
        startDate: new Date(startDate),
        endDate: endDate ? new Date(endDate) : null,
        isActive: true,
        items: {
          create: customerStops.map((stop, idx) => ({
            customerId: stop.customerId,
            dayOfWeek: stop.dayOfWeek || 'MONDAY',
            sequence: idx + 1,
          })),
        },
      },
    });

    res.status(201).json({ id: plan.id });
  } catch (error) {
    console.error('Create journey plan error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Resequence stops in a plan
router.put('/:id/stops/resequence', async (req, res) => {
  try {
    const planId = req.params.id;
    const { stops } = req.body || {};

    if (!Array.isArray(stops) || stops.length === 0) {
      return res.status(400).json({ error: 'stops array is required' });
    }

    const plan = await db.prisma.beatPlan.findFirst({
      where: {
        id: planId,
        ...(req.user.role === 'SALESMAN' ? { salesmanId: req.user.userId } : {}),
      },
      select: { id: true }
    });
    if (!plan) return res.status(404).json({ error: 'Journey plan not found' });

    await db.prisma.$transaction(
      stops.map((stop) =>
        db.prisma.beatPlanItem.updateMany({
          where: {
            beatPlanId: planId,
            customerId: stop.customerId,
            dayOfWeek: stop.dayOfWeek,
          },
          data: { sequence: stop.sequence },
        })
      )
    );

    res.json({ success: true });
  } catch (error) {
    console.error('Resequence journey plan error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Update journey plan
router.put('/:id', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const { name, startDate, endDate, isActive, customerStops } = req.body || {};
    if (customerStops !== undefined) {
      const ids = Array.isArray(customerStops) ? [...new Set(customerStops.map((s) => s && s.customerId).filter(Boolean))] : null;
      const stopsProblem = ids ? checkStops(customerStops) : 'customerStops must be a list';
      if (stopsProblem) return res.status(400).json({ error: stopsProblem, code: 'INVALID_JOURNEY_PLAN' });
      if (ids.length && (await db.prisma.customer.count({ where: { id: { in: ids }, deletedAt: null } })) !== ids.length) return res.status(400).json({ error: 'Every stop must name an existing customer', code: 'INVALID_JOURNEY_PLAN' });
    }

    // Takeover: header and stops change in ONE transaction (a failure between deleting and re-creating stops used to leave an empty plan).
    const updated = await db.prisma.$transaction(async (tx) => {
    const result = await tx.beatPlan.updateMany({
      where: {
        id: req.params.id,
        ...(req.user.role === 'SALESMAN' ? { salesmanId: req.user.userId } : {}),
      },
      data: {
        name,
        startDate: startDate ? new Date(startDate) : undefined,
        endDate: endDate === undefined ? undefined : (endDate ? new Date(endDate) : null),
        isActive,
      },
    });

    if (result.count === 0) return false;

    if (customerStops) {
      await tx.beatPlanItem.deleteMany({
        where: { beatPlanId: req.params.id },
      });

      await tx.beatPlanItem.createMany({
        data: customerStops.map((stop, idx) => ({
          beatPlanId: req.params.id,
          customerId: stop.customerId,
          dayOfWeek: stop.dayOfWeek || 'MONDAY',
          sequence: idx + 1,
        })),
      });
    }
    return true;
    });
    if (!updated) return res.status(404).json({ error: 'Journey plan not found' });

    res.json({ id: req.params.id, ...req.body });
  } catch (error) {
    console.error('Update journey plan error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Toggle plan active status
router.put('/:id/toggle', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const plan = await db.prisma.beatPlan.findFirst({
      where: {
        id: req.params.id,
        ...(req.user.role === 'SALESMAN' ? { salesmanId: req.user.userId } : {}),
      }
    });
    if (!plan) return res.status(404).json({ error: 'Plan not found' });

    const updated = await db.prisma.beatPlan.update({
      where: { id: req.params.id },
      data: { isActive: !plan.isActive },
    });
    res.json(updated);
  } catch (error) {
    console.error('Toggle plan error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Delete journey plan
router.delete('/:id', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    await db.prisma.beatPlanItem.deleteMany({
      where: { beatPlanId: req.params.id },
    });

    await db.prisma.beatPlan.delete({ where: { id: req.params.id } });
    res.json({ message: 'Journey plan deleted successfully' });
  } catch (error) {
    console.error('Delete journey plan error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
