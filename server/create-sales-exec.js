
const fetch = require('node-fetch');

const API_URL = 'http://localhost:3001/api';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SALES_EMAIL = process.env.SALES_EMAIL;
const SALES_PASSWORD = process.env.SALES_PASSWORD;

async function createSalesExec() {
    try {
        if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !SALES_EMAIL || !SALES_PASSWORD || SALES_PASSWORD.length < 12) {
            throw new Error('ADMIN_EMAIL, ADMIN_PASSWORD, SALES_EMAIL, and SALES_PASSWORD (min 12 chars) are required.');
        }

        // 1. Login as Admin
        console.log('Logging in as admin...');
        const loginRes = await fetch(`${API_URL}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
        });

        if (!loginRes.ok) {
            throw new Error(`Login failed: ${loginRes.statusText}`);
        }

        const { token } = await loginRes.json();
        console.log('Logged in, token received.');

        // 2. Create Sales Executive
        const salesExec = {
            email: SALES_EMAIL,
            password: SALES_PASSWORD,
            name: 'John Salesman',
            role: 'SALESMAN',
            territoryId: null // Optional for now
        };

        console.log('Creating sales executive...');
        const createRes = await fetch(`${API_URL}/users`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify(salesExec)
        });

        if (createRes.status === 409) {
            console.log('Sales executive already exists.');
            return;
        }

        if (!createRes.ok) {
            const err = await createRes.text();
            throw new Error(`Failed to create user: ${err}`);
        }

        const newUser = await createRes.json();
        console.log('Sales executive created successfully:', newUser);

    } catch (error) {
        console.error('Error:', error.message);
        process.exit(1);
    }
}

createSalesExec();
