const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();
const db = require('../database');
const requireRole = require('../middleware/requireRole');

router.use(requireRole(['ADMIN', 'ACCOUNTANT', 'SALESMAN']));

// Get all expenses
router.get('/', async (req, res) => {
    try {
        const where = req.user.role === 'SALESMAN' ? { salesmanId: req.user.userId } : {};
        const expenses = await db.prisma.expense.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            include: {
                salesman: {
                    select: { id: true, name: true }
                },
                approvedBy: {
                    select: { id: true, name: true }
                }
            }
        });

        // Transform for frontend
        const result = expenses.map(exp => ({
            id: exp.id,
            expense_number: exp.expenseNumber,
            salesman_id: exp.salesmanId,
            salesman_name: exp.salesman?.name || 'Unknown',
            category: exp.category,
            amount: parseFloat(exp.amount.toString()),
            date: exp.date.toISOString().split('T')[0],
            description: exp.description,
            receipt_url: exp.receiptUrl,
            status: exp.status,
            approved_by: exp.approvedBy?.name,
            approval_date: exp.approvalDate?.toISOString().split('T')[0],
            notes: exp.notes
        }));

        res.json(result);
    } catch (error) {
        console.error('Get expenses error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get single expense
router.get('/:id', async (req, res) => {
    try {
        const expense = await db.prisma.expense.findFirst({
            where: {
                id: req.params.id,
                ...(req.user.role === 'SALESMAN' ? { salesmanId: req.user.userId } : {})
            },
            include: {
                salesman: { select: { id: true, name: true } },
                approvedBy: { select: { id: true, name: true } }
            }
        });

        if (!expense) {
            return res.status(404).json({ error: 'Expense not found' });
        }

        res.json({
            id: expense.id,
            expense_number: expense.expenseNumber,
            salesman_id: expense.salesmanId,
            salesman_name: expense.salesman?.name,
            category: expense.category,
            amount: parseFloat(expense.amount.toString()),
            date: expense.date.toISOString().split('T')[0],
            description: expense.description,
            receipt_url: expense.receiptUrl,
            status: expense.status,
            approved_by: expense.approvedBy?.name,
            notes: expense.notes
        });
    } catch (error) {
        console.error('Get expense error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Create expense
router.post('/', async (req, res) => {
    try {
        const { salesmanId, category, amount, date, description, receiptUrl, notes } = req.body;
        const ownerId = req.user.role === 'SALESMAN' ? req.user.userId : salesmanId;
        const value = Number(amount); const when = new Date(date);
        if (!ownerId) return res.status(400).json({ error: 'Choose the salesman' });
        if (!String(category || '').trim()) return res.status(400).json({ error: 'Choose a category' });
        if (!(value > 0) || value >= 1e7) return res.status(400).json({ error: 'Enter an amount above 0' });
        if (Number.isNaN(when.getTime()) || when.getTime() > Date.now() + 86400000) return res.status(400).json({ error: 'Enter a valid date, not in the future' });
        if (receiptUrl && !/^\/api\/files\/[A-Za-z0-9._-]+$/.test(String(receiptUrl))) return res.status(400).json({ error: 'Upload the receipt first' });
        if (!await db.prisma.user.findFirst({ where: { id: ownerId, deletedAt: null }, select: { id: true } })) return res.status(404).json({ error: 'Salesman not found' });

        // Generate number
        const lastExpense = await db.prisma.expense.findFirst({
            orderBy: { expenseNumber: 'desc' }
        });
        let nextNum = 1;
        if (lastExpense?.expenseNumber) {
            const match = lastExpense.expenseNumber.match(/EXP-(\d+)/);
            if (match) nextNum = parseInt(match[1], 10) + 1;
        }
        const expenseNumber = `EXP-${nextNum.toString().padStart(5, '0')}`;

        const expense = await db.prisma.expense.create({
            data: {
                expenseNumber,
                salesmanId: ownerId,
                category,
                amount: value,
                date: when,
                description,
                receiptUrl,
                notes,
                status: 'Pending'
            },
            include: {
                salesman: { select: { id: true, name: true } }
            }
        });

        console.log(`✅ Expense created: ${expenseNumber}`);
        res.status(201).json({
            id: expense.id,
            expense_number: expenseNumber
        });
    } catch (error) {
        console.error('Create expense error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Approve expense
router.put('/:id/approve', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
    try {
        const userId = req.user?.userId;
        const expense = await db.prisma.expense.update({
            where: { id: req.params.id },
            data: {
                status: 'Approved',
                approvedById: userId,
                approvalDate: new Date()
            }
        });
        console.log(`✅ Expense approved: ${expense.expenseNumber}`);
        res.json(expense);
    } catch (error) {
        console.error('Approve expense error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Reject expense
router.put('/:id/reject', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
    try {
        const userId = req.user?.userId;
        const { notes } = req.body;
        const expense = await db.prisma.expense.update({
            where: { id: req.params.id },
            data: {
                status: 'Rejected',
                approvedById: userId,
                approvalDate: new Date(),
                notes: notes || 'Rejected'
            }
        });
        console.log(`✅ Expense rejected: ${expense.expenseNumber}`);
        res.json(expense);
    } catch (error) {
        console.error('Reject expense error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Mark as reimbursed
router.put('/:id/reimburse', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
    try {
        const expense = await db.prisma.expense.update({
            where: { id: req.params.id },
            data: { status: 'Reimbursed' }
        });
        console.log(`✅ Expense reimbursed: ${expense.expenseNumber}`);
        res.json(expense);
    } catch (error) {
        console.error('Reimburse expense error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Update expense
router.put('/:id', async (req, res) => {
    try {
        const { category, amount, date, description, receiptUrl, notes } = req.body;

        const result = await db.prisma.expense.updateMany({
            where: {
                id: req.params.id,
                ...(req.user.role === 'SALESMAN' ? { salesmanId: req.user.userId, status: 'Pending' } : {})
            },
            data: {
                category,
                amount,
                date: date ? new Date(date) : undefined,
                description,
                receiptUrl,
                notes
            }
        });
        if (result.count === 0) return res.status(404).json({ error: 'Expense not found' });
        res.json({ id: req.params.id, ...req.body });
    } catch (error) {
        console.error('Update expense error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Delete expense
router.delete('/:id', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
    try {
        await db.prisma.expense.delete({ where: { id: req.params.id } });
        res.json({ message: 'Expense deleted successfully' });
    } catch (error) {
        console.error('Delete expense error:', error);
        if (dbErrors(res, error)) return;
        res.status(500).json({ error: 'Internal server error' });
    }
});

module.exports = router;
