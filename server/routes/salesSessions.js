const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();
const db = require('../database');
const { v4: uuidv4 } = require('uuid');

// Get all sales sessions
router.get('/', async (req, res) => {
    try {
        const sessions = await db.prisma.salesSession.findMany({
            include: {
                salesman: {
                    select: {
                        id: true,
                        name: true,
                        email: true
                    }
                }
            },
            orderBy: {
                startTime: 'desc'
            }
        });

        // Transform data to match frontend expectations if needed
        const formattedSessions = sessions.map(session => ({
            id: session.id,
            salesman_id: session.salesmanId,
            salesman_name: session.salesman.name,
            session_date: session.startTime,
            start_time: session.startTime,
            end_time: session.endTime,
            status: session.status,
            opening_cash: parseFloat(session.openingCash),
            closing_cash: session.closingCash ? parseFloat(session.closingCash) : null,
            total_orders_value: parseFloat(session.totalOrders),
            total_collections_value: parseFloat(session.totalCollections),
            discrepancy_notes: session.discrepancyNotes,
            // calculate duration if closed
            duration: session.endTime ? formatDuration(new Date(session.startTime), new Date(session.endTime)) : null
        }));

        res.json(formattedSessions);
    } catch (error) {
        console.error('Get sales sessions error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get session details
router.get('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const session = await db.prisma.salesSession.findUnique({
            where: { id },
            include: {
                salesman: {
                    select: {
                        id: true,
                        name: true,
                        email: true
                    }
                }
            }
        });

        if (!session) {
            return res.status(404).json({ error: 'Session not found' });
        }

        const formattedSession = {
            id: session.id,
            salesman_id: session.salesmanId,
            salesman_name: session.salesman.name,
            session_date: session.startTime,
            start_time: session.startTime,
            end_time: session.endTime,
            status: session.status,
            opening_cash: parseFloat(session.openingCash),
            closing_cash: session.closingCash ? parseFloat(session.closingCash) : null,
            total_orders_value: parseFloat(session.totalOrders),
            total_collections_value: parseFloat(session.totalCollections),
            discrepancy_notes: session.discrepancyNotes,
            duration: session.endTime ? formatDuration(new Date(session.startTime), new Date(session.endTime)) : null
        };

        res.json(formattedSession);
    } catch (error) {
        console.error('Get sales session details error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Start a new session
router.post('/start', async (req, res) => {
    try {
        const { salesman_id, opening_cash } = req.body;

        if (!salesman_id) {
            return res.status(400).json({ error: 'Salesman ID is required' });
        }

        // Check if salesman already has an open session
        const existingSession = await db.prisma.salesSession.findFirst({
            where: {
                salesmanId: salesman_id,
                status: 'Open'
            }
        });

        if (existingSession) {
            return res.status(400).json({ error: 'Salesman already has an open session' });
        }

        const session = await db.prisma.salesSession.create({
            data: {
                id: uuidv4(),
                salesmanId: salesman_id,
                startTime: new Date(),
                openingCash: opening_cash || 0,
                status: 'Open'
            }
        });

        console.log(`✅ Sales session started for salesman ${salesman_id}`);
        res.status(201).json(session);
    } catch (error) {
        console.error('Start sales session error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

function formatDuration(start, end) {
    const diffMs = end - start;
    const hours = Math.floor(diffMs / 3600000);
    const minutes = Math.floor((diffMs % 3600000) / 60000);
    return `${hours}h ${minutes}m`;
}

module.exports = router;
