/**
 * POST /api/deliveries/:id/proof (launch readiness, group A). The mobile Deliveries screen's "Add delivery proof" called this
 * route, which did not exist. It records a proof note and/or a proof photo against a delivery without changing its status
 * (completing a delivery stays PUT /:id/complete).
 *
 * Body: JSON { proofNotes, proofDate } or multipart with field `proof` (image/PDF, checked by the upload middleware) and the
 * same text fields. Each proof is appended to the delivery notes as one line stamped with the server time, the device time
 * (when valid) and the user, so earlier proofs are never overwritten; a new photo replaces proof_url and the line names it.
 * A salesman may add proof only to deliveries of his own orders (others answer 404). Every proof is written to the audit log.
 */
const db = require('../database');
const auditService = require('./auditService');

const MAX_NOTE = 1000;
const fail = (res, status, error, code) => res.status(status).json({ error, code });

async function addProof(req, res) {
  const raw = req.body?.proofNotes ?? req.body?.proof_notes ?? req.body?.notes;
  const note = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  const fileUrl = req.file ? `/api/files/${req.file.filename}` : null;
  if (!note && !fileUrl) return fail(res, 400, 'Add a proof note or attach a proof photo', 'PROOF_REQUIRED');
  if (note.length > MAX_NOTE) return fail(res, 400, `Proof notes are limited to ${MAX_NOTE} characters`, 'PROOF_TOO_LONG');

  const claimedRaw = req.body?.proofDate ?? req.body?.proof_date;
  const claimed = claimedRaw ? new Date(claimedRaw) : null;
  const deviceTime = claimed && !Number.isNaN(claimed.getTime()) ? claimed.toISOString() : null;

  try {
    const result = await db.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM deliveries WHERE id = ${req.params.id} FOR UPDATE`;
      const delivery = await tx.delivery.findFirst({
        where: { id: req.params.id, deletedAt: null },
        select: { id: true, status: true, notes: true, proofUrl: true, driverId: true, invoice: { select: { invoiceNo: true, order: { select: { salesmanId: true } } } } }
      });
      if (!delivery) return null;
      if (req.user?.role === 'SALESMAN' && delivery.driverId !== req.user.userId && delivery.invoice?.order?.salesmanId !== req.user.userId) return null;

      const now = new Date().toISOString();
      const who = req.user?.email || req.user?.userId || 'unknown';
      const parts = [`[Proof ${now}${deviceTime ? ` (device ${deviceTime})` : ''} by ${who}]`];
      if (note) parts.push(note);
      if (fileUrl) parts.push(`photo ${fileUrl}${delivery.proofUrl ? ` replaces ${delivery.proofUrl}` : ''}`);
      const line = parts.join(' ');
      const updated = await tx.delivery.update({
        where: { id: delivery.id },
        data: { notes: delivery.notes ? `${delivery.notes}\n${line}` : line, ...(fileUrl ? { proofUrl: fileUrl } : {}) }
      });
      await auditService.record({
        prisma: tx, actor: req, entity: 'Delivery', entityId: delivery.id, action: 'DELIVERY_PROOF_ADDED',
        details: { invoiceNo: delivery.invoice?.invoiceNo, note: note || null, proofUrl: fileUrl, previousProofUrl: fileUrl ? delivery.proofUrl : undefined, deviceTime }
      });
      return updated;
    });
    if (!result) return fail(res, 404, 'Delivery not found', 'DELIVERY_NOT_FOUND');
    return res.status(201).json({ message: 'Delivery proof recorded', delivery: result });
  } catch (error) {
    console.error('Add delivery proof error:', error);
    return fail(res, 500, 'Internal server error');
  }
}

module.exports = { addProof, MAX_NOTE };
