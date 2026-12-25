const express = require('express');
const dbErrors = require('../middleware/dbErrors');
const router = express.Router();

// Takeover: the web form uses snake_case keys but the API returned Prisma's camelCase row, so the form loaded blank and a save
// could reset fields. Responses now carry snake_case (the form's shape); camelCase keys are kept too for other callers.
const view = (row) => (row ? {
  ...row,
  company_name: row.companyName, company_name_ar: row.companyNameAr, company_trn: row.companyTrn, company_address: row.companyAddress,
  company_address_ar: row.companyAddressAr, bilingual_prints: row.bilingualPrints, timezone: row.timezone, currency: row.currency,
  company_emirate: row.companyEmirate, company_city: row.companyCity
} : row);
const db = require('../database');
const requirePermission = require('../middleware/requirePermission');
const { PERMISSIONS } = require('../services/permissionMatrix');

router.get('/', requirePermission(PERMISSIONS.CONFIGURATION_VIEW), async (req, res) => {
  try {
    const row = await db.prisma.settingsCompany.findUnique({ where: { id: 1 } });
    res.json({ data: view(row) });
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
      currency,
      company_emirate,
      company_city
    } = req.body || {};

    if (company_trn !== undefined && String(company_trn || '').trim() && !/^1\d{14}$/.test(String(company_trn).trim())) {
      return res.status(400).json({ error: 'TRN must be 15 digits starting with 1', code: 'INVALID_TRN' });
    }
    if (company_emirate !== undefined && company_emirate && !require('../services/peppolAe').emirateCode(company_emirate)) {
      return res.status(400).json({ error: 'company_emirate must be a UAE emirate', code: 'INVALID_EMIRATE' });
    }
    await db.prisma.settingsCompany.update({
      where: { id: 1 },
      data: {
        companyName: company_name,
        companyNameAr: company_name_ar,
        companyTrn: company_trn === undefined ? undefined : (String(company_trn || '').trim() || null),
        companyAddress: company_address,
        companyAddressAr: company_address_ar,
        ...(bilingual_prints !== undefined ? { bilingualPrints: !!bilingual_prints } : {}),
        ...(timezone !== undefined ? { timezone: timezone || 'Asia/Dubai' } : {}),
        ...(currency !== undefined ? { currency: currency || 'AED' } : {}),
        ...(company_emirate !== undefined ? { companyEmirate: company_emirate || 'Dubai' } : {}),
        ...(company_city !== undefined ? { companyCity: company_city || null } : {})
      }
    });

    const row = await db.prisma.settingsCompany.findUnique({ where: { id: 1 } });
    res.json({ data: view(row) });
  } catch (error) {
    console.error('Update company settings error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to update company settings' });
  }
});

module.exports = router;
