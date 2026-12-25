const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();
const db = require('../database');
const noteService = require('../services/noteService');
const compliancePrintService = require('../services/compliancePrintService');
const requireRole = require('../middleware/requireRole');

const debitNoteOptions = {
  numberField: 'debit_note_number',
  includeReason: true,
  getReason: (note) => note.reason || note.lines[0]?.description || 'N/A'
};

// Get all debit notes
router.get('/', async (req, res) => {
  try {
    const debitNotes = await db.prisma.debitNote.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        customer: { select: { id: true, name: true, address: true, officeAddress: true, trn: true } },
        originalInvoice: { select: { id: true, invoiceNo: true, createdAt: true } },
        approvedBy: { select: { id: true, name: true } },
        lines: {
          include: {
            product: {
              select: { id: true, name: true, itemCode: true }
            }
          }
        }
      }
    });

    const result = debitNotes.map((note) => noteService.mapNoteForList(note, debitNoteOptions));

    res.json(result);
  } catch (error) {
    console.error('Get debit notes error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get single debit note
router.get('/:id', async (req, res) => {
  try {
    const debitNote = await db.prisma.debitNote.findUnique({
      where: { id: req.params.id },
      include: {
        customer: { select: { id: true, name: true, address: true, officeAddress: true, trn: true } },
        originalInvoice: { select: { id: true, invoiceNo: true, createdAt: true } },
        approvedBy: { select: { id: true, name: true } },
        lines: {
          include: {
            product: { select: { id: true, name: true, itemCode: true } }
          }
        }
      }
    });

    if (!debitNote) {
      return res.status(404).json({ error: 'Debit note not found' });
    }

    res.json(noteService.mapNoteForDetail(debitNote, debitNoteOptions));
  } catch (error) {
    console.error('Get debit note error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Create debit note
router.post('/', async (req, res) => {
  try {
    noteService.assertOfficeLines(req.body);
    const { note: debitNote, number } = await noteService.createNote({
      modelName: 'debitNote',
      prefix: 'DN',
      data: req.body,
      includeReason: true
    });

    console.log(`✅ Debit note created: ${number}`);
    res.status(201).json({ id: debitNote.id, number });
  } catch (error) {
    console.error('Create debit note error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error', details: error.statusCode ? error.message : undefined });
  }
});

router.get('/:id/print', async (req, res) => {
  try {
    const debitNote = await db.prisma.debitNote.findUnique({
      where: { id: req.params.id },
      include: {
        customer: { select: { id: true, name: true, address: true, officeAddress: true, trn: true } },
        originalInvoice: { select: { id: true, invoiceNo: true, createdAt: true } },
        approvedBy: { select: { id: true, name: true } },
        lines: { include: { product: { select: { id: true, name: true, itemCode: true } } } }
      }
    });
    if (!debitNote) return res.status(404).json({ error: 'Debit note not found' });
    const company = await db.getCompanySettings().catch(() => ({}));
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(compliancePrintService.renderNoteHtml({ note: debitNote, type: 'debit', company }));
  } catch (error) {
    console.error('Print debit note error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Update debit note status
router.put('/:id/status', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const { status } = req.body;
    const debitNote = await noteService.updateNoteStatus('debitNote', req.params.id, status, req.user);
    res.json(debitNote);
  } catch (error) {
    console.error('Update debit note status error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error' });
  }
});

module.exports = router;
