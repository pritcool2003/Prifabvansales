const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const db = require('../database');
const requireRole = require('../middleware/requireRole');

const storageService = require('../services/storageService');

const router = express.Router();
const allowedRoles = ['ADMIN', 'ACCOUNTANT', 'AUDITOR'];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
    cb(allowed.includes(file.mimetype) ? null : new Error('Only PDF and image documents are allowed'), allowed.includes(file.mimetype));
  }
});

router.use(requireRole(allowedRoles));

const toNumber = (value) => Number(value || 0);

const toDateOnly = (value) => {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
};

const addDays = (date, days) => {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  next.setHours(0, 0, 0, 0);
  return next;
};

const audit = async (req, action, entityId, diffJson = {}) => {
  await db.prisma.auditLog.create({
    data: {
      userId: req.user?.userId || null,
      entity: 'Compliance',
      entityId,
      action,
      diffJson
    }
  }).catch((error) => console.error('Compliance audit log error:', error));
};

const statusForItem = (item) => {
  if (item.completedAt) return 'Compliant';
  const today = toDateOnly(new Date());
  const dueDate = toDateOnly(item.dueDate);
  const days = Math.ceil((dueDate.getTime() - today.getTime()) / 86400000);
  if (days < 0) return 'Overdue';
  if (days <= 30) return 'Due Soon';
  return 'Compliant';
};

const mapDocument = (doc) => ({
  id: doc.id,
  name: doc.originalName,
  mime_type: doc.mimeType,
  size: doc.size,
  uploaded_at: doc.createdAt
});

const mapItem = (item) => ({
  id: item.id,
  type: item.type,
  title: item.title,
  description: item.description || '',
  due_date: item.dueDate,
  status: statusForItem(item),
  authority: item.authority,
  reference_number: item.referenceNumber,
  amount: item.amount === null || item.amount === undefined ? null : toNumber(item.amount),
  completed_at: item.completedAt,
  last_updated: item.updatedAt,
  documents: (item.documents || []).map(mapDocument)
});

const csvEscape = (value) => {
  if (value === null || value === undefined) return '';
  const text = value instanceof Date ? value.toISOString() : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const toCsv = (rows) => {
  if (!rows.length) return '';
  const columns = [...rows.reduce((set, row) => {
    Object.keys(row).forEach((key) => set.add(key));
    return set;
  }, new Set())];
  return [
    columns.map(csvEscape).join(','),
    ...rows.map((row) => columns.map((column) => csvEscape(row[column])).join(','))
  ].join('\n');
};

const quarterRange = (year, quarter) => {
  const startMonth = (quarter - 1) * 3;
  const start = new Date(year, startMonth, 1);
  const end = new Date(year, startMonth + 3, 0);
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);
  return { start, end };
};

const periodKeyFor = (year, quarter) => `${year}-Q${quarter}`;

const parsePeriodKey = (periodKey) => {
  const match = String(periodKey || '').match(/^(\d{4})-Q([1-4])$/);
  if (!match) return null;
  return { year: Number(match[1]), quarter: Number(match[2]) };
};

const recentQuarterKeys = () => {
  const now = new Date();
  let year = now.getFullYear();
  let quarter = Math.floor(now.getMonth() / 3) + 1;
  const keys = [];

  for (let i = 0; i < 4; i += 1) {
    keys.push(periodKeyFor(year, quarter));
    quarter -= 1;
    if (quarter === 0) {
      quarter = 4;
      year -= 1;
    }
  }

  return keys;
};

const buildVatReturn = async (periodKey, savedReturns = new Map()) => {
  const parsed = parsePeriodKey(periodKey);
  if (!parsed) throw new Error('Invalid VAT return period');

  const { start, end } = quarterRange(parsed.year, parsed.quarter);
  const dueDate = addDays(end, 28);
  const [invoiceTotals, creditTotals, debitTotals] = await Promise.all([
    db.prisma.invoice.aggregate({
      where: {
        deletedAt: null,
        status: { not: 'CANCELLED' },
        createdAt: { gte: start, lte: end }
      },
      _sum: { subtotal: true, taxTotal: true }
    }),
    db.prisma.creditNote.aggregate({
      where: {
        status: { not: 'Cancelled' },
        date: { gte: start, lte: end }
      },
      _sum: { totalExVat: true, totalVat: true }
    }),
    db.prisma.debitNote.aggregate({
      where: {
        status: { not: 'Cancelled' },
        date: { gte: start, lte: end }
      },
      _sum: { totalExVat: true, totalVat: true }
    })
  ]);

  const saved = savedReturns.get(periodKey);
  const salesAmount = toNumber(invoiceTotals._sum.subtotal) - toNumber(creditTotals._sum.totalExVat) + toNumber(debitTotals._sum.totalExVat);
  const vatAmount = toNumber(invoiceTotals._sum.taxTotal);
  const adjustmentAmount = toNumber(debitTotals._sum.totalVat) - toNumber(creditTotals._sum.totalVat);
  const netVatAmount = vatAmount + adjustmentAmount;
  const calculatedStatus = saved?.status === 'FILED'
    ? 'Filed'
    : dueDate < toDateOnly(new Date())
      ? 'Overdue'
      : 'Pending';

  return {
    id: saved?.id || periodKey,
    period_key: periodKey,
    period: `Q${parsed.quarter} ${parsed.year}`,
    period_start: start,
    period_end: end,
    due_date: dueDate,
    status: calculatedStatus,
    sales_amount: salesAmount,
    vat_amount: vatAmount,
    adjustment_amount: adjustmentAmount,
    net_vat_amount: netVatAmount,
    filed_date: saved?.filedDate || null,
    filing_reference: saved?.filingReference || null
  };
};

const getVatReturns = async (periodKey = null) => {
  const keys = periodKey ? [periodKey] : recentQuarterKeys();
  const saved = await db.prisma.vATReturn.findMany({
    where: { periodKey: { in: keys } }
  });
  const savedMap = new Map(saved.map((record) => [record.periodKey, record]));
  return Promise.all(keys.map((key) => buildVatReturn(key, savedMap)));
};

router.get('/items', async (req, res) => {
  try {
    const items = await db.prisma.complianceItem.findMany({
      where: { deletedAt: null },
      include: { documents: { orderBy: { createdAt: 'desc' } } },
      orderBy: { dueDate: 'asc' }
    });
    res.json(items.map(mapItem));
  } catch (error) {
    console.error('Get compliance items error:', error);
    res.status(500).json({ error: 'Failed to load compliance items' });
  }
});

router.post('/items', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const { type, title, description, authority, reference_number, amount, due_date, notes } = req.body;
    if (!type || !title || !authority || !due_date) {
      return res.status(400).json({ error: 'Type, title, authority, and due date are required' });
    }

    const item = await db.prisma.complianceItem.create({
      data: {
        type,
        title,
        description,
        authority,
        referenceNumber: reference_number || null,
        amount: amount === '' || amount === null || amount === undefined ? null : Number(amount),
        dueDate: toDateOnly(due_date),
        notes
      },
      include: { documents: true }
    });

    await audit(req, 'CREATE_ITEM', item.id, { title, type, dueDate: due_date });
    res.status(201).json(mapItem(item));
  } catch (error) {
    console.error('Create compliance item error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to create compliance item' });
  }
});

router.patch('/items/:id', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const { type, title, description, authority, reference_number, amount, due_date, completed_at, notes } = req.body;
    const item = await db.prisma.complianceItem.update({
      where: { id: req.params.id },
      data: {
        ...(type !== undefined ? { type } : {}),
        ...(title !== undefined ? { title } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(authority !== undefined ? { authority } : {}),
        ...(reference_number !== undefined ? { referenceNumber: reference_number || null } : {}),
        ...(amount !== undefined ? { amount: amount === '' || amount === null ? null : Number(amount) } : {}),
        ...(due_date !== undefined ? { dueDate: toDateOnly(due_date) } : {}),
        ...(completed_at !== undefined ? { completedAt: completed_at ? new Date(completed_at) : null } : {}),
        ...(notes !== undefined ? { notes } : {})
      },
      include: { documents: { orderBy: { createdAt: 'desc' } } }
    });

    await audit(req, 'UPDATE_ITEM', item.id, req.body);
    res.json(mapItem(item));
  } catch (error) {
    console.error('Update compliance item error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to update compliance item' });
  }
});

router.post('/items/:id/complete', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const item = await db.prisma.complianceItem.update({
      where: { id: req.params.id },
      data: { completedAt: new Date() },
      include: { documents: { orderBy: { createdAt: 'desc' } } }
    });
    await audit(req, 'COMPLETE_ITEM', item.id, { title: item.title });
    res.json(mapItem(item));
  } catch (error) {
    console.error('Complete compliance item error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to mark item complete' });
  }
});

router.delete('/items/:id', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const item = await db.prisma.complianceItem.update({
      where: { id: req.params.id },
      data: { deletedAt: new Date() }
    });
    await audit(req, 'DELETE_ITEM', item.id, { title: item.title });
    res.json({ ok: true });
  } catch (error) {
    console.error('Delete compliance item error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to delete compliance item' });
  }
});

router.post('/items/:id/documents', requireRole(['ADMIN', 'ACCOUNTANT']), upload.single('document'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Document file is required' });

    const safeName = req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const filename = `${Date.now()}-${Math.round(Math.random() * 1e9)}-${safeName}`;

    const storageResult = await storageService.uploadFile({
      buffer: req.file.buffer,
      filename,
      mimetype: req.file.mimetype,
      folder: 'compliance'
    });

    const doc = await db.prisma.complianceDocument.create({
      data: {
        itemId: req.params.id,
        originalName: req.file.originalname,
        fileName: filename,
        mimeType: req.file.mimetype,
        size: req.file.size,
        storagePath: storageResult.filePath || filename,
        uploadedById: req.user?.userId || null
      }
    });

    await audit(req, 'UPLOAD_DOCUMENT', req.params.id, { documentId: doc.id, name: doc.originalName });
    res.status(201).json(mapDocument(doc));
  } catch (error) {
    console.error('Upload compliance document error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to upload compliance document' });
  }
});

router.get('/items/:id/documents/:documentId/download', async (req, res) => {
  try {
    const doc = await db.prisma.complianceDocument.findFirst({
      where: { id: req.params.documentId, itemId: req.params.id }
    });
    if (!doc) return res.status(404).json({ error: 'Document not found' });

    await audit(req, 'DOWNLOAD_DOCUMENT', req.params.id, { documentId: doc.id, name: doc.originalName });

    try {
      const fileData = await storageService.getFile({ filename: doc.fileName, folder: 'compliance' });
      res.setHeader('Content-Type', doc.mimeType || fileData.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(doc.originalName)}"`);
      if (fileData.stream && typeof fileData.stream.pipe === 'function') {
        return fileData.stream.pipe(res);
      }
    } catch (_e) {
      if (doc.storagePath && fs.existsSync(doc.storagePath)) {
        return res.download(doc.storagePath, doc.originalName);
      }
      return res.status(404).json({ error: 'Document file missing' });
    }
  } catch (error) {
    console.error('Download compliance document error:', error);
    res.status(500).json({ error: 'Failed to download compliance document' });
  }
});

router.get('/vat-returns', async (req, res) => {
  try {
    res.json(await getVatReturns());
  } catch (error) {
    console.error('Get VAT returns error:', error);
    res.status(500).json({ error: 'Failed to load VAT returns' });
  }
});

router.post('/vat-returns/:periodKey/file', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const [draft] = /^[\w-]{4,20}$/.test(req.params.periodKey) ? await getVatReturns(req.params.periodKey).catch(() => []) : [];
    if (!draft) return res.status(404).json({ error: 'VAT period not found' });
    const filingReference = req.body.filing_reference || `LOCAL-${draft.period_key}`;
    const saved = await db.prisma.vATReturn.upsert({
      where: { periodKey: draft.period_key },
      update: {
        salesAmount: draft.sales_amount,
        vatAmount: draft.vat_amount,
        adjustmentAmount: draft.adjustment_amount,
        netVatAmount: draft.net_vat_amount,
        status: 'FILED',
        filingReference,
        filedDate: new Date(),
        filedById: req.user?.userId || null
      },
      create: {
        periodKey: draft.period_key,
        period: draft.period,
        periodStart: toDateOnly(draft.period_start),
        periodEnd: toDateOnly(draft.period_end),
        dueDate: toDateOnly(draft.due_date),
        salesAmount: draft.sales_amount,
        vatAmount: draft.vat_amount,
        adjustmentAmount: draft.adjustment_amount,
        netVatAmount: draft.net_vat_amount,
        status: 'FILED',
        filingReference,
        filedDate: new Date(),
        filedById: req.user?.userId || null
      }
    });

    await audit(req, 'FILE_VAT_RETURN', saved.periodKey, { filingReference, netVatAmount: toNumber(saved.netVatAmount) });
    res.json((await getVatReturns(saved.periodKey))[0]);
  } catch (error) {
    console.error('File VAT return error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to file VAT return' });
  }
});

router.get('/vat-returns/:periodKey/download', async (req, res) => {
  try {
    const [vatReturn] = await getVatReturns(req.params.periodKey).catch(() => []);
    if (!vatReturn) return res.status(404).json({ error: 'VAT period not found' });
    const csv = toCsv([vatReturn]);
    await audit(req, 'DOWNLOAD_VAT_RETURN', vatReturn.period_key, { period: vatReturn.period });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="vat-return-${vatReturn.period_key}.csv"`);
    res.send(csv);
  } catch (error) {
    console.error('Download VAT return error:', error);
    res.status(500).json({ error: 'Failed to download VAT return' });
  }
});

router.get('/report', async (req, res) => {
  try {
    const [items, vatReturns] = await Promise.all([
      db.prisma.complianceItem.findMany({
        where: { deletedAt: null },
        include: { documents: true },
        orderBy: { dueDate: 'asc' }
      }),
      getVatReturns()
    ]);

    const rows = [
      ...items.map((item) => ({
        section: 'Compliance Item',
        name: item.title,
        type: item.type,
        status: statusForItem(item),
        due_date: item.dueDate.toISOString().slice(0, 10),
        authority: item.authority,
        reference: item.referenceNumber || '',
        amount: item.amount === null || item.amount === undefined ? '' : toNumber(item.amount),
        documents: item.documents.length
      })),
      ...vatReturns.map((vatReturn) => ({
        section: 'VAT Return',
        name: vatReturn.period,
        type: 'VAT',
        status: vatReturn.status,
        due_date: new Date(vatReturn.due_date).toISOString().slice(0, 10),
        authority: 'Federal Tax Authority',
        reference: vatReturn.filing_reference || '',
        amount: vatReturn.net_vat_amount,
        documents: ''
      }))
    ];

    const csv = toCsv(rows);
    await audit(req, 'GENERATE_REPORT', 'summary', { rows: rows.length, exportBytes: Buffer.byteLength(csv, 'utf8') });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="compliance-report.csv"');
    res.send(csv);
  } catch (error) {
    console.error('Compliance report error:', error);
    res.status(500).json({ error: 'Failed to generate compliance report' });
  }
});

module.exports = router;
