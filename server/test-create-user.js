const fetch = require('node-fetch');

async function main() {
    try {
        const adminEmail = process.env.ADMIN_EMAIL;
        const adminPassword = process.env.ADMIN_PASSWORD;
        const testSalesPassword = process.env.TEST_SALES_PASSWORD;
        if (!adminEmail || !adminPassword || !testSalesPassword || testSalesPassword.length < 12) {
            throw new Error('ADMIN_EMAIL, ADMIN_PASSWORD, and TEST_SALES_PASSWORD (min 12 chars) are required.');
        }

        // 1. Login as admin
        const loginRes = await fetch('http://localhost:3001/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: adminEmail, password: adminPassword })
        });

        if (!loginRes.ok) {
            console.error('Login failed:', await loginRes.text());
            return;
        }

        const loginData = await loginRes.json();
        const token = loginData.token;
        console.log('Logged in, token:', token ? 'Yes' : 'No');

        // 2. Create Sales Executive
        const createRes = await fetch('http://localhost:3001/api/users', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({
                name: 'Test Salesman',
                email: 'test.salesman@example.com',
                password: testSalesPassword,
                role: 'SALESMAN'
            })
        });

        if (createRes.ok) {
            console.log('User created successfully:', await createRes.json());
        } else {
            console.error('Create user failed:', await createRes.text());
        }

    } catch (e) {
        console.error('Error:', e);
    }
}

main();
