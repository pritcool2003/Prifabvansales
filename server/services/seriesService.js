const db = require('../database');
function pad(num, size){ return String(num).padStart(size, '0'); }

function reserveNumber(type, branch = 'MAIN') {
  return db.prisma.$transaction(async (prisma) => {
    const series = await prisma.documentSeries.findFirst({
      where: { type, branch, active: true },
      select: { id: true }
    });
    if (!series) throw new Error(`Series not found for ${type}/${branch}`);

    const updated = await prisma.documentSeries.update({
      where: { id: series.id },
      data: { nextNo: { increment: 1 } },
      select: { prefix: true, padding: true, nextNo: true }
    });

    const reservedNo = updated.nextNo - 1;
    return `${updated.prefix}${pad(reservedNo, updated.padding)}`;
  });
}
module.exports = { reserveNumber };
