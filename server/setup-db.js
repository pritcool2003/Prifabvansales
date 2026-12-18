const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

const prisma = new PrismaClient();

async function setupDatabase() {
  try {
    console.log('Setting up database...');
    const adminEmail = process.env.ADMIN_EMAIL;
    const adminPassword = process.env.ADMIN_PASSWORD;

    if (!adminEmail || !adminPassword || adminPassword.length < 12) {
      throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD (min 12 chars) are required to seed an admin user.');
    }
    
    // Create default admin user
    const existingAdmin = await prisma.user.findUnique({
      where: { email: adminEmail }
    });
    
    if (!existingAdmin) {
      const hashedPassword = await bcrypt.hash(adminPassword, 10);
      await prisma.user.create({
        data: {
          id: uuidv4(),
          email: adminEmail,
          password: hashedPassword,
          name: 'Admin User',
          role: 'ADMIN'
        }
      });
      console.log(`Default admin user created: ${adminEmail}`);
    } else {
      console.log('✅ Default admin user already exists');
    }
    
    // Create sample categories
    const categories = [
      { name: 'Beverages', description: 'Soft drinks, juices, and beverages' },
      { name: 'Snacks', description: 'Chips, crackers, and snack items' },
      { name: 'Dairy', description: 'Milk, cheese, and dairy products' },
      { name: 'Confectionery', description: 'Chocolates, candies, and sweets' }
    ];
    
    for (const category of categories) {
      await prisma.category.upsert({
        where: { name: category.name },
        update: {},
        create: {
          id: uuidv4(),
          ...category
        }
      });
    }
    console.log('✅ Sample categories created');
    
    console.log('Database setup complete!');
  } catch (error) {
    console.error('Error setting up database:', error);
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

setupDatabase().catch((error) => {
  console.error('Database setup failed:', error);
  process.exit(1);
});
