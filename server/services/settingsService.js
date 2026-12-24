const db = require('../database');
const auditService = require('./auditService');

/** Typed defaults for configuration stored in system_settings. */
const DEFAULTS = Object.freeze({
  'inventory.allocation': Object.freeze({
    // TERRITORY_DEFAULT | MOST_STOCK | PRIORITY_LIST | MANUAL
    strategy: 'TERRITORY_DEFAULT',
    // fill a shortfall from other warehouses
    allowSplit: false,
    // allocate what is available and leave the rest unfulfilled
    allowPartial: false,
    // allocate automatically when an office / pre-sales order is approved
    autoAllocateOnApproval: true,
    // create the tax invoice when the delivery is confirmed (DELIVERY) or leave it manual (MANUAL)
    invoiceOn: 'DELIVERY',
    warehousePriority: [],
    // roles that may choose a warehouse other than the strategy's
    overrideRoles: ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'WAREHOUSE']
  }),
  // Return authorisation thresholds (2026-12-24, SalesWorx "return authorization thresholds"). A return whose value AND units are
  // both within the limits is approved automatically; anything larger waits for a supervisor. null = every return waits.
  'returns.authorization': Object.freeze({ autoApproveMaxValue: null, autoApproveMaxUnits: null }),
  // Automatic field warnings (2026-12-24): unvisited outlets after this UAE hour, sales behind the month by this many
  // percentage points, van stock at or below this many units.
  // UAE PDPL controls (2026-12-24, services/privacyService.js)
  'privacy.notices': Object.freeze({ version: 1, contactEmail: null, texts: {
    STAFF: { en: "{company} uses VanSales to run its sales, stock and finance work. As a user we process your name, work email, role, the actions you take in the system (for the audit trail) and, when you approve work, the time and your account. We use this to run the business, keep records the law requires, and protect the system. We keep your account data while you work here and audit records as long as the related business records must be kept (tax records at least 5 years). Your data is stored where {company} has chosen to host VanSales; ask {contact} for details. You can ask to see, correct or delete your personal data, or object to its use, by contacting {contact}.", ar: "تستخدم {companyAr} نظام VanSales لإدارة أعمال المبيعات والمخزون والمالية. بصفتك مستخدمًا، نعالج اسمك وبريدك الإلكتروني للعمل ودورك والإجراءات التي تقوم بها في النظام (لسجل التدقيق)، وعند اعتمادك لأي عمل، الوقت وحسابك. نستخدم ذلك لتشغيل الأعمال والاحتفاظ بالسجلات التي يتطلبها القانون وحماية النظام. نحتفظ ببيانات حسابك طوال فترة عملك، وبسجلات التدقيق طوال المدة الواجب الاحتفاظ فيها بالسجلات التجارية المرتبطة (السجلات الضريبية خمس سنوات على الأقل). تُخزَّن بياناتك حيث اختارت {companyAr} استضافة النظام؛ للتفاصيل تواصل مع {contact}. يمكنك طلب الاطلاع على بياناتك الشخصية أو تصحيحها أو حذفها أو الاعتراض على استخدامها بالتواصل مع {contact}." },
    SALESMAN: { en: "{company} uses the VanSales app for your daily route, sales and collections. We process your name, work account, the visits, orders, collections and photos you record, and your device's location. Location: the app records your position only between Day Start and Day End, and at each customer check-in, to plan routes, confirm visits and keep you and the company's goods and cash safe. It is not recorded outside the working day. Location history is deleted after the period set by {company} (180 days unless changed). Sales and cash records are kept as long as the law requires (tax records at least 5 years). Your data is stored where {company} hosts VanSales; ask {contact} for details. You can ask to see, correct or delete your personal data, or object to its use, by contacting {contact}.", ar: "تستخدم {companyAr} تطبيق VanSales لخط سيرك اليومي والمبيعات والتحصيل. نعالج اسمك وحساب العمل، والزيارات والطلبات والتحصيلات والصور التي تسجلها، وموقع جهازك. الموقع: يسجل التطبيق موقعك فقط بين بدء اليوم وإنهاء اليوم، وعند تسجيل الوصول لدى كل عميل، لتخطيط المسارات وتأكيد الزيارات وحماية سلامتك وبضائع الشركة والنقد. لا يُسجَّل الموقع خارج يوم العمل. يُحذف سجل المواقع بعد المدة التي تحددها {companyAr} (180 يومًا ما لم تُغيَّر). تُحفظ سجلات المبيعات والنقد طوال المدة التي يتطلبها القانون (السجلات الضريبية خمس سنوات على الأقل). تُخزَّن بياناتك حيث تستضيف {companyAr} النظام؛ للتفاصيل تواصل مع {contact}. يمكنك طلب الاطلاع على بياناتك الشخصية أو تصحيحها أو حذفها أو الاعتراض على استخدامها بالتواصل مع {contact}." },
    PORTAL: { en: "{company} runs this ordering portal. We process your name, email, the company you buy for, the orders you place and when you sign in. We use this to take and deliver your orders, invoice your company and keep the records the law requires (tax records at least 5 years). We send order and delivery messages only if your company has agreed to receive them. Your data is stored where {company} hosts the portal; ask {contact} for details. You can ask to see, correct or delete your personal data, or object to its use, by contacting {contact}.", ar: "تدير {companyAr} بوابة الطلبات هذه. نعالج اسمك وبريدك الإلكتروني والشركة التي تشتري لها والطلبات التي تقدمها ووقت تسجيل دخولك. نستخدم ذلك لاستلام طلباتك وتوصيلها وإصدار فواتير لشركتك والاحتفاظ بالسجلات التي يتطلبها القانون (السجلات الضريبية خمس سنوات على الأقل). لا نرسل رسائل الطلبات والتوصيل إلا إذا وافقت شركتك على استلامها. تُخزَّن بياناتك حيث تستضيف {companyAr} البوابة؛ للتفاصيل تواصل مع {contact}. يمكنك طلب الاطلاع على بياناتك الشخصية أو تصحيحها أو حذفها أو الاعتراض على استخدامها بالتواصل مع {contact}." },
  } }),
  // days to keep personal data that is not a tax record; null = keep (tax records are never deleted by the retention job)
  'privacy.retention': Object.freeze({ enabled: true, locationLogDays: 180, messageDays: 730, notificationLogDays: 365, aiLogDays: 365, fieldAlertDays: 730, visitSkipDays: 730 }),
  // where this installation's data lives (ISO country codes), for cross-border transfer checks
  'privacy.dataLocation': Object.freeze({ hostingCountry: null, hostingProvider: null, backupCountry: null, fileStorageCountry: null, emailSmsProviderCountry: null, transferBasis: null, notes: null }),
  'alerts.fieldWarnings': Object.freeze({ enabled: true, unvisitedAlertHour: 19, targetLagPercent: 15, lowStockUnits: 5 })
});

function validateSetting(key, value, fail) {
  const numOrNull = (k, { int = false, min = 0, max = 1e9 } = {}) => {
    if (value[k] === undefined) return;
    if (value[k] === null || value[k] === '') { value[k] = null; return; }
    const v = Number(value[k]);
    if (!Number.isFinite(v) || v < min || v > max || (int && !Number.isInteger(v))) fail(`${k} must be ${int ? 'a whole number' : 'a number'} from ${min} to ${max}`);
    value[k] = v;
  };
  if (key === 'returns.authorization') {
    for (const k of Object.keys(value)) if (!['autoApproveMaxValue', 'autoApproveMaxUnits'].includes(k)) fail(`Unknown field ${k}`);
    numOrNull('autoApproveMaxValue', { max: 1e7 }); numOrNull('autoApproveMaxUnits', { int: true, max: 1e6 });
  }
  if (key === 'privacy.retention') {
    for (const k of Object.keys(value)) if (!['enabled', 'locationLogDays', 'messageDays', 'notificationLogDays', 'aiLogDays', 'fieldAlertDays', 'visitSkipDays'].includes(k)) fail(`Unknown field ${k}`);
    if (value.enabled !== undefined && typeof value.enabled !== 'boolean') fail('enabled must be true or false');
    for (const k of ['locationLogDays', 'messageDays', 'notificationLogDays', 'aiLogDays', 'fieldAlertDays', 'visitSkipDays']) numOrNull(k, { int: true, min: 30, max: 3650 });
  }
  if (key === 'privacy.dataLocation') {
    for (const k of Object.keys(value)) if (!['hostingCountry', 'hostingProvider', 'backupCountry', 'fileStorageCountry', 'emailSmsProviderCountry', 'transferBasis', 'notes'].includes(k)) fail(`Unknown field ${k}`);
    for (const k of ['hostingCountry', 'backupCountry', 'fileStorageCountry', 'emailSmsProviderCountry']) {
      if (value[k] === undefined || value[k] === null || value[k] === '') { if (value[k] === '') value[k] = null; continue; }
      if (!/^[A-Z]{2}$/.test(String(value[k]))) fail(`${k} must be a 2-letter country code such as AE`);
    }
    for (const k of ['hostingProvider', 'transferBasis', 'notes']) if (value[k] !== undefined && value[k] !== null) value[k] = String(value[k]).slice(0, 1000);
  }
  if (key === 'alerts.fieldWarnings') {
    for (const k of Object.keys(value)) if (!['enabled', 'unvisitedAlertHour', 'targetLagPercent', 'lowStockUnits'].includes(k)) fail(`Unknown field ${k}`);
    if (value.enabled !== undefined && typeof value.enabled !== 'boolean') fail('enabled must be true or false');
    for (const [k, o] of [['unvisitedAlertHour', { int: true, max: 23 }], ['targetLagPercent', { max: 100 }], ['lowStockUnits', { int: true, max: 100000 }]]) {
      numOrNull(k, o);
      if (value[k] === null) fail(`${k} is required`);
    }
  }
}

const VALID_STRATEGIES = ['TERRITORY_DEFAULT', 'MOST_STOCK', 'PRIORITY_LIST', 'MANUAL'];

async function get(key, prisma = db.prisma) {
  const row = await prisma.systemSetting.findUnique({ where: { key } });
  const base = DEFAULTS[key] || {};
  return { ...base, ...(row?.value || {}) };
}

async function set(key, value, user) {
  if (!DEFAULTS[key]) {
    const error = new Error(`Unknown setting ${key}`);
    error.statusCode = 404;
    throw error;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    const error = new Error('value must be an object'); error.statusCode = 400; error.code = 'INVALID_SETTING'; throw error;
  }
  value = { ...value };
  validateSetting(key, value, (m) => { const error = new Error(m); error.statusCode = 400; error.code = 'INVALID_SETTING'; throw error; });
  if (key === 'inventory.allocation') {
    if (value.strategy && !VALID_STRATEGIES.includes(value.strategy)) {
      const error = new Error(`strategy must be one of ${VALID_STRATEGIES.join(', ')}`);
      error.statusCode = 400;
      error.code = 'INVALID_SETTING';
      throw error;
    }
    if (value.invoiceOn && !['DELIVERY', 'MANUAL'].includes(value.invoiceOn)) {
      const error = new Error('invoiceOn must be DELIVERY or MANUAL');
      error.statusCode = 400;
      error.code = 'INVALID_SETTING';
      throw error;
    }
  }
  return db.prisma.$transaction(async (tx) => {
    const before = await get(key, tx);
    const merged = { ...before, ...value };
    await tx.systemSetting.upsert({ where: { key }, update: { value: merged, updatedBy: user?.userId || null }, create: { key, value: merged, updatedBy: user?.userId || null } });
    await auditService.record({ prisma: tx, actor: { userId: user?.userId }, entity: 'SystemSetting', entityId: key, action: 'SETTING_CHANGED', details: { before, after: merged } });
    return merged;
  });
}

module.exports = { DEFAULTS, VALID_STRATEGIES, get, set };
