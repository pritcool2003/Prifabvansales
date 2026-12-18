const express = require('express');
const router = express.Router();
const db = require('../database');
const requirePermission = require('../middleware/requirePermission');
const { PERMISSIONS } = require('../services/permissionMatrix');

router.get('/', requirePermission(PERMISSIONS.CONFIGURATION_VIEW), async (req, res) => {
  try {
    const row = await db.prisma.settingsCompany.findUnique({ where: { id: 1 } });
    res.json({ data: row });
  } catch (error) {
    console.error('Get company settings error:', error);
    res.status(500).json({ error: 'Failed to fetch company settings' });
  }
});

router.put('/', requirePermission(PERMISSIONS.CONFIGURATION_MANAGE), async (req, res) => {
  try {
    const {
      company_name,
      company_name_ar,
      company_trn,
      company_address,
      company_address_ar,
      bilingual_prints,
      timezone,
      currency
    } = req.body || {};

    await db.prisma.settingsCompany.update({
      where: { id: 1 },
      data: {
        companyName: company_name,
        companyNameAr: company_name_ar,
        companyTrn: company_trn,
        companyAddress: company_address,
        companyAddressAr: company_address_ar,
        bilingualPrints: !!bilingual_prints,
        timezone: timezone || 'Asia/Dubai',
        currency: currency || 'AED'
      }
    });

    const row = await db.prisma.settingsCompany.findUnique({ where: { id: 1 } });
    res.json({ data: row });
  } catch (error) {
    console.error('Update company settings error:', error);
    res.status(500).json({ error: 'Failed to update company settings' });
  }
});

module.exports = router;
