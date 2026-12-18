const fetch = require('node-fetch');

async function main() {
    try {
        const adminEmail = process.env.ADMIN_EMAIL;
        const adminPassword = process.env.ADMIN_PASSWORD;
        if (!adminEmail || !adminPassword) {
            throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD are required.');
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

        // 2. Create Customer
        const customerData = {
            name: 'Test Customer',
            email: 'test.customer@example.com',
            phone: '+971501234567',
            address: 'Test Address',
            city: 'Dubai',
            country: 'UAE',
            customerGroup: 'Retail',
            customerCategory: 'A',
            customerType: 'Cash',
            creditLimit: 1000,
            creditDays: 30
        };

        const createRes = await fetch('http://localhost:3001/api/customers', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify(customerData)
        });

        if (createRes.ok) {
            const createdCustomer = await createRes.json();
            console.log('Customer created successfully:', createdCustomer.customerCode);

            // 3. Verify Customer exists in DB (via GET)
            const getRes = await fetch('http://localhost:3001/api/customers', {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                }
            });

            if (getRes.ok) {
                const customers = await getRes.json();
                const found = customers.find(c => c.id === createdCustomer.id);
                if (found) {
                    console.log('✅ SUCCESS: Customer found in database list.');
                } else {
                    console.error('❌ FAILED: Customer not found in list after creation.');
                }
            }

        } else {
            console.error('Create customer failed:', await createRes.text());
        }

    } catch (e) {
        console.error('Error:', e);
    }
}

main();
