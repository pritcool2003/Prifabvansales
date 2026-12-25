const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();
const db = require('../database');
const noteService = require('../services/noteService');
const compliancePrintService = require('../services/compliancePrintService');
const requireRole = require('../middleware/requireRole');

const creditNoteOptions = {
  numberField: 'credit_note_number',
  getReason: (note) => note.lines[0]?.description || 'N/A',
  withFinancials: true // M4.4.3 (S2)
};

// M4.4.3 (S2): relations needed by the server-computed return link and applied/unapplied amounts
const financialIncludes = {
  allocations: { where: { reversedAt: null }, select: { amount: true, reversedAt: true } },
  salesReturn: { select: { id: true, returnNumber: true } }
};

// Get all credit notes
router.get('/', async (req, res) => {
  try {
    const creditNotes = await db.prisma.creditNote.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        customer: { select: { id: true, name: true, address: true, officeAddress: true, trn: true } },
        originalInvoice: { select: { id: true, invoiceNo: true, createdAt: true } },
        approvedBy: { select: { id: true, name: true } },
        ...financialIncludes,
        lines: {
          include: {
            product: {
              select: { id: true, name: true, itemCode: true }
            }
          }
        }
      }
    });

    const result = creditNotes.map((note) => noteService.mapNoteForList(note, creditNoteOptions));

    res.json(result);
  } catch (error) {
    console.error('Get credit notes error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get single credit note
router.get('/:id', async (req, res) => {
  try {
    const creditNote = await db.prisma.creditNote.findUnique({
      where: { id: req.params.id },
      include: {
        customer: { select: { id: true, name: true, address: true, officeAddress: true, trn: true } },
        originalInvoice: { select: { id: true, invoiceNo: true, createdAt: true } },
        approvedBy: { select: { id: true, name: true } },
        ...financialIncludes,
        lines: {
          include: {
            product: { select: { id: true, name: true, itemCode: true } }
          }
        }
      }
    });

    if (!creditNote) {
      return res.status(404).json({ error: 'Credit note not found' });
    }

    res.json(noteService.mapNoteForDetail(creditNote, creditNoteOptions));
  } catch (error) {
    console.error('Get credit note error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Create credit note
router.post('/', async (req, res) => {
  try {
    noteService.assertOfficeLines(req.body);
    const { note: creditNote, number } = await noteService.createNote({
      modelName: 'creditNote',
      prefix: 'CN',
      data: req.body
    });

    console.log(`✅ Credit note created: ${number}`);
    res.status(201).json({ id: creditNote.id, number });
  } catch (error) {
    console.error('Create credit note error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error', details: error.statusCode ? error.message : undefined });
  }
});

router.get('/:id/print', async (req, res) => {
  try {
    const creditNote = await db.prisma.creditNote.findUnique({
      where: { id: req.params.id },
      include: {
        customer: { select: { id: true, name: true, address: true, officeAddress: true, trn: true } },
        originalInvoice: { select: { id: true, invoiceNo: true, createdAt: true } },
        approvedBy: { select: { id: true, name: true } },
        lines: { include: { product: { select: { id: true, name: true, itemCode: true } } } }
      }
    });
    if (!creditNote) return res.status(404).json({ error: 'Credit note not found' });
    const company = await db.getCompanySettings().catch(() => ({}));
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(compliancePrintService.renderNoteHtml({ note: creditNote, type: 'credit', company }));
  } catch (error) {
    console.error('Print credit note error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Update credit note status
router.put('/:id/status', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const { status } = req.body;
    const creditNote = await noteService.updateNoteStatus('creditNote', req.params.id, status, req.user);
    res.json(creditNote);
  } catch (error) {
    console.error('Update credit note status error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error' });
  }
});

module.exports = router;
