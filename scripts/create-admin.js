const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

const prisma = new PrismaClient();

async function createAdminUser() {
  console.log('Attempting to create admin user...');
  try {
    const adminEmail = process.env.ADMIN_EMAIL;
    const adminPassword = process.env.ADMIN_PASSWORD;

    if (!adminEmail || !adminPassword || adminPassword.length < 12) {
      throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD (min 12 chars) are required.');
    }

    const existingAdmin = await prisma.user.findUnique({
      where: { email: adminEmail },
    });

    if (existingAdmin) {
      console.log(`Admin user "${adminEmail}" already exists.`);
      return;
    }

    console.log('Admin user not found. Creating new admin user...');
    const hashedPassword = await bcrypt.hash(adminPassword, 10);
    const userId = uuidv4();

    await prisma.user.create({
      data: {
        id: userId,
        email: adminEmail,
        password: hashedPassword,
        name: 'Admin User',
        role: 'ADMIN',
      },
    });

    console.log(`Successfully created admin user: ${adminEmail}`);

  } catch (error) {
    console.error('❌ Error creating admin user:');
    console.error('This likely means the database is not running or the DATABASE_URL in your .env file is incorrect.');
    console.error('--------------------------------------------------');
    console.error(error);
    console.error('--------------------------------------------------');
  } finally {
    await prisma.$disconnect();
    console.log('Database connection closed.');
  }
}

createAdminUser();
