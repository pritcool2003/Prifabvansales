const express = require('express');
const router = express.Router();
const db = require('../database');
const requirePermission = require('../middleware/requirePermission');
const { PERMISSIONS } = require('../services/permissionMatrix');
const reports = require('../services/operationalReportService');

const REPORT_ENTITY = 'OperationalReport';

const reportCatalog = {
  'daily-sales': { name: 'Daily Sales Summary', permission: PERMISSIONS.REPORT_DAILY_SALES, handler: reports.dailySalesByRouteSalesman },
  'vat': { name: 'Tax Report', permission: PERMISSIONS.REPORT_VAT, handler: reports.vatReport },
  'outstanding-aging': { name: 'Customer Aging', permission: PERMISSIONS.REPORT_AGING, handler: reports.outstandingAging },
  'cash-collections': { name: 'Collection Report', permission: PERMISSIONS.REPORT_CASH_COLLECTION, handler: reports.cashCollectionReport },
  'stock-variance': { name: 'Stock Variance Report', permission: PERMISSIONS.REPORT_STOCK_VARIANCE, handler: reports.stockVarianceReport },
  'van-stock': { name: 'Van Stock Report', permission: PERMISSIONS.REPORT_VAN_STOCK, handler: reports.vanStockReport },
  'returns-damage-expiry': { name: 'Returns Report', permission: PERMISSIONS.REPORT_RETURNS_DAMAGE_EXPIRY, handler: reports.returnsDamageExpiryReport },
  'visit-productivity': { name: 'Visit Report', permission: PERMISSIONS.REPORT_VISIT_PRODUCTIVITY, handler: reports.customerVisitProductivity },
  'settlement-variance': { name: 'Settlement Variance', permission: PERMISSIONS.REPORT_STOCK_VARIANCE, handler: reports.settlementVarianceReport },
};

const flattenRows = (payload) => {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.rows)) return payload.rows;
  if (Array.isArray(payload?.data)) return payload.data;
  return [];
};

const csvEscape = (value) => {
  if (value === null || value === undefined) return '';
  const text = value instanceof Date ? value.toISOString() : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const toCsv = (payload) => {
  const rows = flattenRows(payload);
  const columns = [...rows.reduce((set, row) => {
    Object.keys(row || {}).forEach((key) => set.add(key));
    return set;
  }, new Set())];
  if (columns.length === 0) return '';
  return [
    columns.map(csvEscape).join(','),
    ...rows.map((row) => columns.map((column) => csvEscape(row?.[column])).join(','))
  ].join('\n');
};

const recordReportActivity = async ({ req, reportId, reportName, action, rowCount, exportBytes = 0 }) => {
  await db.prisma.auditLog.create({
    data: {
      userId: req.user?.userId || req.user?.id || null,
      entity: REPORT_ENTITY,
      entityId: reportId,
      action,
      diffJson: {
        reportId,
        reportName,
        rowCount,
        exportBytes,
        format: String(req.query.format || 'json').toLowerCase()
      }
    }
  });
};

const parseAuditDiff = (diffJson) => {
  if (!diffJson) return {};
  if (typeof diffJson === 'string') {
    try {
      return JSON.parse(diffJson);
    } catch {
      return {};
    }
  }
  return diffJson;
};

const formatLastGenerated = (date) => {
  if (!date) return null;
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min${minutes === 1 ? '' : 's'}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr${hours === 1 ? '' : 's'}`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
};

const reportRoute = (reportId, config) => [
  requirePermission(config.permission),
  async (req, res) => {
    try {
      const payload = await config.handler(req.query, req.user);
      const rowCount = flattenRows(payload).length;
      if (String(req.query.format || '').toLowerCase() === 'csv') {
        const csv = toCsv(payload);
        await recordReportActivity({
          req,
          reportId,
          reportName: config.name,
          action: 'EXPORT',
          rowCount,
          exportBytes: Buffer.byteLength(csv, 'utf8')
        });
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="operational-report.csv"');
        return res.send(csv);
      }

      await recordReportActivity({
        req,
        reportId,
        reportName: config.name,
        action: 'GENERATE',
        rowCount
      });
      res.json(payload);
    } catch (error) {
      console.error('Operational report error:', error);
      res.status(500).json({ error: 'Failed to generate report' });
    }
  }
];

router.get('/summary', async (req, res) => {
  try {
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const [reportsGenerated, exportLogs, lastGenerated] = await Promise.all([
      db.prisma.auditLog.count({
        where: {
          entity: REPORT_ENTITY,
          action: 'GENERATE',
          ts: { gte: monthStart }
        }
      }),
      db.prisma.auditLog.findMany({
        where: {
          entity: REPORT_ENTITY,
          action: 'EXPORT'
        },
        select: { diffJson: true }
      }),
      db.prisma.auditLog.findFirst({
        where: {
          entity: REPORT_ENTITY,
          action: { in: ['GENERATE', 'EXPORT'] }
        },
        orderBy: { ts: 'desc' },
        select: { entityId: true, action: true, diffJson: true, ts: true }
      })
    ]);

    const totalExportBytes = exportLogs.reduce((sum, log) => {
      const diff = parseAuditDiff(log.diffJson);
      return sum + Number(diff.exportBytes || 0);
    }, 0);
    const lastDiff = parseAuditDiff(lastGenerated?.diffJson);

    res.json({
      reportsGenerated,
      scheduledReports: 0,
      dataExportedBytes: totalExportBytes,
      lastGenerated: lastGenerated ? {
        reportId: lastGenerated.entityId,
        reportName: lastDiff.reportName || reportCatalog[lastGenerated.entityId]?.name || lastGenerated.entityId,
        action: lastGenerated.action,
        generatedAt: lastGenerated.ts,
        relativeTime: formatLastGenerated(lastGenerated.ts)
      } : null
    });
  } catch (error) {
    console.error('Operational report summary error:', error);
    res.status(500).json({ error: 'Failed to load report summary' });
  }
});

Object.entries(reportCatalog).forEach(([reportId, config]) => {
  router.get(`/${reportId}`, ...reportRoute(reportId, config));
});

module.exports = router;
