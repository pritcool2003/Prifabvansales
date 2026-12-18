const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const envPath = path.join(__dirname, '..', '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([^#=]+)=(.*)$/);
    if (match && !process.env[match[1].trim()]) {
      process.env[match[1].trim()] = match[2].trim();
    }
  }
}

const prisma = new PrismaClient();

const dayOfWeek = () => (
  ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'][new Date().getDay()]
);

async function main() {
  const raj = await prisma.user.findUnique({ where: { email: 'raj@vansales.com' } });
  if (!raj) {
    throw new Error('raj@vansales.com was not found.');
  }

  let territory = await prisma.territory.findFirst({ where: { name: 'Raj Mobile Test Territory' } });
  if (!territory) {
    territory = await prisma.territory.create({
      data: {
        name: 'Raj Mobile Test Territory',
        description: 'Local development territory for the vansales mobile preview.'
      }
    });
  }

  await prisma.user.update({
    where: { id: raj.id },
    data: { territoryId: territory.id }
  });

  const customers = await prisma.customer.findMany({
    where: { deletedAt: null, status: 'active' },
    orderBy: { createdAt: 'asc' },
    take: 10
  });

  for (const customer of customers) {
    if (!customer.territoryId) {
      await prisma.customer.update({
        where: { id: customer.id },
        data: { territoryId: territory.id }
      });
    }
  }

  let van = await prisma.van.findFirst({ where: { salesmanId: raj.id } });
  if (!van) {
    van = await prisma.van.create({
      data: {
        plateNumber: 'DXB-RAJ-001',
        model: 'Mobile Test Van',
        salesmanId: raj.id
      }
    });
  }

  const seedProducts = [
    { itemCode: 'MOB-TEST-001', name: 'Bottled Water 500ml', sku: 'WATER-500', price: 1.5, stockQuantity: 500, minStockLevel: 24 },
    { itemCode: 'MOB-TEST-002', name: 'Orange Juice 1L', sku: 'JUICE-1L', price: 6.5, stockQuantity: 240, minStockLevel: 12 }
  ];

  const products = [];
  for (const product of seedProducts) {
    products.push(await prisma.product.upsert({
      where: { itemCode: product.itemCode },
      update: {
        name: product.name,
        sku: product.sku,
        price: product.price,
        stockQuantity: product.stockQuantity,
        minStockLevel: product.minStockLevel,
        status: 'active',
        deletedAt: null
      },
      create: {
        ...product,
        cost: product.price * 0.65,
        status: 'active'
      }
    }));
  }

  for (const product of products) {
    await prisma.vanStock.upsert({
      where: {
        salesmanId_productId_batchKey: {
          salesmanId: raj.id,
          productId: product.id,
          batchKey: 'NO_BATCH'
        }
      },
      update: {
        vanId: van.id,
        quantity: 48
      },
      create: {
        salesmanId: raj.id,
        vanId: van.id,
        productId: product.id,
        batchKey: 'NO_BATCH',
        quantity: 48
      }
    });
  }

  if (customers.length > 0) {
    let plan = await prisma.beatPlan.findFirst({
      where: {
        salesmanId: raj.id,
        name: 'Raj Daily Mobile Route',
        isActive: true
      }
    });

    if (!plan) {
      plan = await prisma.beatPlan.create({
        data: {
          name: 'Raj Daily Mobile Route',
          salesmanId: raj.id,
          startDate: new Date(),
          isActive: true
        }
      });
    }

    const today = dayOfWeek();
    for (const [index, customer] of customers.entries()) {
      const existingItem = await prisma.beatPlanItem.findFirst({
        where: {
          beatPlanId: plan.id,
          customerId: customer.id,
          dayOfWeek: today
        }
      });

      if (!existingItem) {
        await prisma.beatPlanItem.create({
          data: {
            beatPlanId: plan.id,
            customerId: customer.id,
            dayOfWeek: today,
            sequence: index + 1
          }
        });
      }
    }
  }

  console.log('Mobile test data is ready for raj@vansales.com.');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
