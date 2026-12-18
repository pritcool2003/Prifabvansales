const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function testDeliveries() {
    try {
        console.log('Testing Deliveries Query...');
        const deliveries = await prisma.delivery.findMany({
            orderBy: { createdAt: 'desc' },
            include: {
                invoice: {
                    select: {
                        invoiceNo: true,
                        grandTotal: true,
                        order: {
                            select: {
                                customer: {
                                    select: {
                                        name: true
                                    }
                                }
                            }
                        }
                    }
                }
            }
        });

        console.log(`Found ${deliveries.length} deliveries.`);

        // Test mapping
        const formatted = deliveries.map(delivery => {
            try {
                return {
                    id: delivery.id,
                    invoiceNumber: delivery.invoice?.invoiceNo,
                    customer: delivery.invoice?.order?.customer?.name,
                    amount: parseFloat(delivery.invoice?.grandTotal)
                };
            } catch (e) {
                console.error('Mapping error for delivery:', delivery.id, e);
                throw e;
            }
        });

        console.log('Mapping successful:', JSON.stringify(formatted[0], null, 2));

    } catch (error) {
        console.error('❌ QUERY ERROR:', error);
    } finally {
        await prisma.$disconnect();
    }
}

testDeliveries();
