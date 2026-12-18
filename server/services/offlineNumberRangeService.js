const db = require('../database');

const DEFAULT_RANGE_SIZE = 100;

const startOfBusinessDay = (value) => {
  const date = value ? new Date(value) : new Date();
  date.setHours(0, 0, 0, 0);
  return date;
};

const formatTemporaryNumber = (range, number) => {
  return `${range.prefix}${String(number).padStart(5, '0')}`;
};

/**
 * Reserves a bounded temporary number range for one salesman/device/day.
 * Official document numbers are still issued by server-side document series
 * during sync; the mobile range keeps offline documents distinct meanwhile.
 */
async function reserveOfflineRange({
  salesmanId,
  deviceId,
  businessDate,
  documentType,
  rangeSize = DEFAULT_RANGE_SIZE
}) {
  if (!salesmanId || !deviceId || !documentType) {
    const error = new Error('salesmanId, deviceId and documentType are required');
    error.statusCode = 400;
    throw error;
  }

  const normalizedDate = startOfBusinessDay(businessDate);
  const safeRangeSize = Math.min(Math.max(Number(rangeSize) || DEFAULT_RANGE_SIZE, 1), 500);

  return db.prisma.$transaction(async (prisma) => {
    const lockKey = `offline_range_${normalizedDate.toISOString().slice(0, 10)}_${documentType}`;
    await prisma.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

    const existing = await prisma.offlineNumberRange.findUnique({
      where: {
        salesmanId_deviceId_businessDate_documentType: {
          salesmanId,
          deviceId,
          businessDate: normalizedDate,
          documentType
        }
      }
    });
    if (existing) return existing;

    const prefix = `TMP-${documentType}-${normalizedDate.toISOString().slice(0, 10).replace(/-/g, '')}-`;
    const latest = await prisma.offlineNumberRange.findFirst({
      where: { businessDate: normalizedDate, documentType },
      orderBy: { endNo: 'desc' }
    });
    const startNo = (latest?.endNo || 0) + 1;
    const endNo = startNo + safeRangeSize - 1;

    return prisma.offlineNumberRange.create({
      data: {
        salesmanId,
        deviceId,
        businessDate: normalizedDate,
        documentType,
        prefix,
        startNo,
        endNo,
        nextNo: startNo
      }
    });
  });
}

module.exports = {
  reserveOfflineRange,
  formatTemporaryNumber,
  startOfBusinessDay
};
