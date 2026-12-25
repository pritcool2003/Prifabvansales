/** Who may reach and change a delivery (security review 2026-12-25). Managers and warehouse: all. Salesman: his orders or assigned to him. */
const db = require('../database');
const { pickFields } = require('../middleware/pickFields');

const bad = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const mine = (userId) => [{ driverId: userId }, { invoice: { order: { salesmanId: userId } } }];

async function guardDelivery(req, res, next, id) {
  if (req.user?.role !== 'SALESMAN') return next();
  try {
    const row = await db.prisma.delivery.findFirst({ where: { id: String(id), deletedAt: null, OR: mine(req.user.userId) }, select: { id: true } });
    return row ? next() : res.status(404).json({ error: 'Delivery not found', code: 'DELIVERY_NOT_FOUND' });
  } catch (e) { return next(e); }
}

async function guardCreate(req, res, next) {
  const invoiceId = req.body?.invoiceId || req.body?.invoice_id;
  if (!invoiceId || typeof invoiceId !== 'string') return res.status(400).json({ error: 'Invoice ID is required' });
  try {
    const inv = await db.prisma.invoice.findFirst({ where: { id: invoiceId, deletedAt: null, ...(req.user?.role === 'SALESMAN' ? { order: { salesmanId: req.user.userId } } : {}) }, select: { id: true } });
    return inv ? next() : res.status(404).json({ error: 'Invoice not found' });
  } catch (e) { return next(e); }
}

async function updateFields(req) {
  const data = pickFields(req.body, ['status', 'notes', 'signedBy', 'driverId']);
  if (data.status !== undefined && !['PENDING', 'DELIVERED'].includes(data.status)) throw bad('Status must be PENDING or DELIVERED');
  if (data.status === 'DELIVERED') data.deliveredAt = new Date();
  if (data.driverId !== undefined) {
    if (!['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'WAREHOUSE'].includes(req.user?.role)) throw bad('Only the office or warehouse can assign a driver', 403);
    if (data.driverId) {
      const d = await db.prisma.user.findFirst({ where: { id: data.driverId, deletedAt: null, role: 'SALESMAN' }, select: { id: true } });
      if (!d) throw bad('Driver not found', 404);
    }
  }
  return data;
}
module.exports = { guardDelivery, guardCreate, updateFields };
