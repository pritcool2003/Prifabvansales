/**
 * Built-in help articles (2026-12-25). Written to the database on first use (server/services/knowledgeBaseService.js).
 * Marks: "## " heading, "- " list, "1. " steps, **bold**. roles: [] = everyone. Keep the wording of buttons as on screen.
 */
const FIELD = ['SALESMAN', 'SUPERVISOR', 'ADMIN'];
const OFFICE = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR'];
const STOCK = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'WAREHOUSE'];

module.exports = [
  { slug: 'what-is-van-sales', category: 'Getting started', sort: 10, keywords: 'van sales basics overview roles glossary words meaning',
    titleEn: 'What van sales is, and who does what', titleAr: 'ما هو البيع بالسيارة ومن يفعل ماذا',
    bodyEn: `
A van salesman drives a fixed route of shops. He sells goods from his van, prints the invoice, collects money and takes back damaged goods. In the evening he hands over unsold stock and cash, and a supervisor checks that everything adds up.

## Who does what
- **Salesman** (phone): visits shops, sells, collects, takes returns, counts stock at day end.
- **Storekeeper** (web): keeps warehouse stock, issues goods to vans, receives them back.
- **Supervisor** (web): approves loads, returns and settlements, gives approval codes, follows the field.
- **Accountant** (web): invoices, payments, credit notes, VAT and e-invoicing.
- **Admin** (web): company settings, users, licence.

## Words you will meet
- **Van stock**: goods on the van now.
- **Geofence**: a circle around the shop. Check-in works only inside it.
- **PDC**: post-dated cheque. It counts only when it clears.
- **Credit note**: money given back on the customer's account.
- **Settlement**: the evening check of stock and cash.
- **Variance**: the difference between what is expected and what was counted.`,
    bodyAr: `
يسير مندوب المبيعات على خط ثابت من المحلات. يبيع البضاعة من سيارته، ويطبع الفاتورة، ويحصّل المبلغ، ويستلم البضاعة التالفة. وفي المساء يسلّم البضاعة المتبقية والنقد، ويتأكد المشرف من تطابق كل شيء.

## من يفعل ماذا
- **المندوب** (الهاتف): يزور المحلات ويبيع ويحصّل ويستلم المرتجعات ويجرد البضاعة آخر اليوم.
- **أمين المستودع** (الويب): يصرف البضاعة للسيارات ويستلم المتبقي.
- **المشرف** (الويب): يعتمد التحميل والمرتجعات والتسويات ويعطي رموز الموافقة.
- **المحاسب** (الويب): الفواتير والمدفوعات والإشعارات الدائنة وضريبة القيمة المضافة.

## كلمات مهمة
- **مخزون السيارة**: البضاعة الموجودة في السيارة الآن.
- **النطاق الجغرافي**: دائرة حول المحل، ولا يمكن تسجيل الوصول إلا داخلها.
- **التسوية**: مراجعة البضاعة والنقد في نهاية اليوم.` },

  { slug: 'sign-in-and-password', category: 'Getting started', sort: 20, keywords: 'login sign in password forgot reset locked account cannot log in',
    titleEn: 'Signing in and passwords', titleAr: 'تسجيل الدخول وكلمة المرور',
    bodyEn: `
1. Open the web address or the phone app and enter your email and password.
2. The first time, read the privacy notice and press **I have read this and agree**.

## If you cannot sign in
- **Invalid credentials**: the email or password is wrong. Check capital letters.
- **Too many attempts**: wait 15 minutes, then try again.
- **Forgotten password**: ask your administrator to set a new one (Sales Executives → edit the person). You are then signed out on every device and sign in with the new password.

On the phone, the first sign-in needs internet. After that the app opens without internet for up to 72 hours.`,
    bodyAr: `
1. افتح التطبيق وأدخل البريد الإلكتروني وكلمة المرور.
2. في المرة الأولى اقرأ إشعار الخصوصية ثم وافق عليه.

## إذا لم تتمكن من الدخول
- **بيانات غير صحيحة**: تأكد من البريد وكلمة المرور والأحرف الكبيرة.
- **محاولات كثيرة**: انتظر 15 دقيقة ثم حاول مرة أخرى.
- **نسيت كلمة المرور**: اطلب من مدير النظام تعيين كلمة جديدة.

أول تسجيل دخول يحتاج إلى الإنترنت. بعدها يعمل التطبيق بدون إنترنت حتى 72 ساعة.` },

  { slug: 'find-anything', category: 'Getting started', sort: 30, keywords: 'search find product customer order invoice barcode code slow',
    titleEn: 'Finding a product, customer, order or invoice',
    bodyEn: `
Use the search box in the top bar. Type at least two letters.

- Type **any words in any order**: "juice oasis" finds "Oasis Orange Juice 1L".
- Type a **code or barcode**: an exact match comes first.
- Type an **order or invoice number**, or part of it.
- Help articles appear in the same results.

In forms, the product and customer boxes work the same way: click, type, choose. They search the full list, not only the items you can see.` },

  { slug: 'start-the-day', category: 'On the road', sort: 10, roles: FIELD, keywords: 'day start begin shift odometer gps tracking morning',
    titleEn: 'Starting your day', titleAr: 'بدء يوم العمل',
    bodyEn: `
1. Open **More → Van Stock** and check that the van holds what was issued to you.
2. Open **More → Day Start**, enter the odometer reading and start.
3. Open the **Route** tab. Today's shops are listed in visiting order.

Your location is recorded only between Day Start and Day End.

If the route is empty, sync first (**More → Sync Status**). If it is still empty, no plan covers today: tell your supervisor.`,
    bodyAr: `
1. افتح **المزيد ← مخزون السيارة** وتأكد من البضاعة المحمّلة.
2. افتح **المزيد ← بدء اليوم** وأدخل قراءة العداد ثم ابدأ.
3. افتح **خط السير** لترى محلات اليوم بالترتيب.

يُسجَّل موقعك فقط بين بدء اليوم ونهايته.

إذا كان خط السير فارغاً، قم بالمزامنة أولاً. وإن بقي فارغاً فأخبر المشرف.` },

  { slug: 'visit-a-shop', category: 'On the road', sort: 20, roles: FIELD, keywords: 'check in checkin check out visit geofence outside blocked approval code skip closed',
    titleEn: 'Visiting a shop: check in, skip, check out', titleAr: 'زيارة المحل: الوصول والتخطي والمغادرة',
    bodyEn: `
1. At the shop, open the **Route** tab and tap **Check In**.
2. Do your work: order, payment, return, shelf audit.
3. Tap **Check Out** and go to the next shop.

## "Check-in blocked"
You are outside the shop's area. Move closer and try again. If you are at the shop and it still fails, the saved position may be wrong: ask your supervisor for an **approval code**. A code works once.

## The shop is closed
Tap **Skip** and choose a reason. A skipped shop with a reason is not counted as forgotten.`,
    bodyAr: `
1. عند المحل افتح **خط السير** واضغط **تسجيل الوصول**.
2. أنجز العمل: طلب أو دفعة أو مرتجع أو جرد الرف.
3. اضغط **تسجيل المغادرة** ثم انتقل إلى المحل التالي.

## رفض تسجيل الوصول
أنت خارج نطاق المحل. اقترب وحاول مرة أخرى. وإن كنت عند المحل فعلاً فاطلب من المشرف **رمز موافقة**، ويُستخدم الرمز مرة واحدة.

## المحل مغلق
اضغط **تخطي** واختر السبب.` },

  { slug: 'sell-from-the-van', category: 'On the road', sort: 30, roles: FIELD, keywords: 'order create sale sell invoice print receipt discount promotion credit limit price',
    titleEn: 'Selling from the van', titleAr: 'البيع من السيارة',
    bodyEn: `
1. In the shop, tap **Create Order**.
2. Search the product by name, code or barcode, and set the quantity.
3. Check the total. VAT, special prices and promotions are applied for you.
4. Confirm. The van stock goes down at once.
5. Open the order and print the invoice.

## If the order is refused
- **Not enough stock**: the van does not hold that quantity.
- **Credit limit exceeded**: collect money first, or ask your supervisor for a credit approval code.
- **Customer blocked**: the office must unblock the account.

You cannot change prices yourself.`,
    bodyAr: `
1. داخل المحل اضغط **إنشاء طلب**.
2. ابحث عن المنتج بالاسم أو الرمز أو الباركود وحدد الكمية.
3. راجع الإجمالي. تُحسب الضريبة والأسعار الخاصة والعروض تلقائياً.
4. أكّد الطلب. ينخفض مخزون السيارة فوراً.
5. افتح الطلب واطبع الفاتورة.

## إذا رُفض الطلب
- **المخزون غير كافٍ**: الكمية غير موجودة في السيارة.
- **تجاوز الحد الائتماني**: حصّل مبلغاً أولاً أو اطلب رمز موافقة من المشرف.
- **العميل موقوف**: يجب أن يعيد المكتب تفعيل الحساب.` },

  { slug: 'collect-payment', category: 'On the road', sort: 40, roles: FIELD, keywords: 'collection payment cash cheque pdc receipt collect money',
    titleEn: 'Collecting a payment', titleAr: 'تحصيل المبالغ',
    bodyEn: `
1. Open the customer and tap **Record Payment**.
2. Choose the method: cash, cheque or card.
3. Choose the invoice, enter the amount and save.
4. Give the customer the receipt.

- A **part payment** is fine: the invoice shows as partially paid.
- For a **post-dated cheque**, enter the bank, cheque number and date. The balance falls only when the cheque clears.
- If you are not sure a payment was saved, look in **Collections** before entering it again.`,
    bodyAr: `
1. افتح العميل واضغط **تسجيل دفعة**.
2. اختر الطريقة: نقد أو شيك أو بطاقة.
3. اختر الفاتورة وأدخل المبلغ ثم احفظ.
4. سلّم العميل الإيصال.

- يمكن قبول **دفعة جزئية**.
- في **الشيك المؤجل** أدخل البنك ورقم الشيك وتاريخه. لا ينخفض الرصيد إلا بعد صرف الشيك.
- إذا لم تكن متأكداً من حفظ الدفعة، راجع **التحصيلات** قبل إدخالها مرة أخرى.` },

  { slug: 'take-a-return', category: 'On the road', sort: 50, roles: FIELD, keywords: 'return damaged expired goods back credit',
    titleEn: 'Taking goods back', titleAr: 'استلام المرتجعات',
    bodyEn: `
1. Open **More → Returns** and start a new return.
2. Choose the customer and the invoice the goods came from.
3. Enter the quantity, the condition (good, damaged, expired) and the reason. Add a photo if asked.
4. Save.

The return waits for approval unless it is within the limits your office has set. The customer's balance changes when the credit note is approved, not before. Never promise a refund on the spot.`,
    bodyAr: `
1. افتح **المزيد ← المرتجعات** وابدأ مرتجعاً جديداً.
2. اختر العميل والفاتورة.
3. أدخل الكمية والحالة (سليم، تالف، منتهي) والسبب، وأضف صورة إن طُلبت.
4. احفظ.

ينتظر المرتجع الموافقة ما لم يكن ضمن الحدود المسموحة. لا يتغير رصيد العميل إلا بعد اعتماد الإشعار الدائن.` },

  { slug: 'work-offline', category: 'On the road', sort: 60, roles: FIELD, keywords: 'offline no internet sync signal waiting pending not sent duplicate',
    titleEn: 'Working without internet', titleAr: 'العمل بدون إنترنت',
    bodyEn: `
Keep working. Orders, payments, returns and visits are saved on the phone and sent when the signal is back.

- **More → Sync Status** shows how many items are waiting.
- Closing the app does not lose them.
- Do not enter the same sale twice. Each item is sent once, even if the phone retries.
- Do not delete the app or clear its data while items are waiting: they would be lost.

Sync before you leave the depot in the morning, and before Day End.`,
    bodyAr: `
استمر في العمل. تُحفظ الطلبات والمدفوعات والمرتجعات في الهاتف وتُرسل عند عودة الإشارة.

- **المزيد ← حالة المزامنة** يعرض عدد العناصر المنتظرة.
- إغلاق التطبيق لا يحذفها.
- لا تُدخل البيع نفسه مرتين.
- لا تحذف التطبيق ولا تمسح بياناته أثناء وجود عناصر منتظرة، لأنها ستُفقد.

قم بالمزامنة قبل مغادرة المستودع صباحاً وقبل نهاية اليوم.` },

  { slug: 'end-the-day', category: 'On the road', sort: 70, roles: FIELD, keywords: 'day end finish cash count settlement unload variance evening',
    titleEn: 'Ending your day', titleAr: 'إنهاء يوم العمل',
    bodyEn: `
1. Sync until **Sync Status** shows nothing waiting.
2. If goods go back to the warehouse, open **More → Unload Van** and enter them.
3. Open **More → Day End**. Count every product left on the van and the cash, note by note.
4. Submit.

The app compares your count with what it expects. Count again if there is a difference, then write the reason. A supervisor approves the settlement; you cannot approve your own.`,
    bodyAr: `
1. قم بالمزامنة حتى لا يبقى شيء في الانتظار.
2. إذا كانت البضاعة ستعود إلى المستودع فافتح **المزيد ← تفريغ السيارة** وأدخلها.
3. افتح **المزيد ← نهاية اليوم** واجرد البضاعة المتبقية والنقد فئة فئة.
4. أرسل.

إذا ظهر فرق فأعد العد ثم اكتب السبب. يعتمد المشرف التسوية ولا يمكنك اعتماد تسويتك.` },

  { slug: 'load-a-van', category: 'Stock', sort: 10, keywords: 'load request issue van stock approve warehouse', roles: [...STOCK, 'SALESMAN'],
    titleEn: 'Loading a van: request, approve, issue',
    bodyEn: `
1. The salesman sends a **load request** (phone: Load Planning; web: Load Requests).
2. A supervisor approves it, and can reduce quantities.
3. The storekeeper presses **Issue** and chooses the warehouse.

Only step 3 moves stock: warehouse down, van up. A request can be issued once.

If Issue is refused, the warehouse does not hold enough. Check **Stock Ledger** for that product.` },

  { slug: 'receive-goods', category: 'Stock', sort: 20, roles: STOCK, keywords: 'grn goods receipt purchase order supplier batch expiry receive',
    titleEn: 'Receiving goods from a supplier',
    bodyEn: `
1. Open **Goods Receipts** and choose the purchase order and the warehouse.
2. Search each product, enter the quantity received, and the batch and expiry date when there is one.
3. Save. Warehouse stock goes up and the stock ledger shows the receipt.

Enter what actually arrived, not what was ordered. The rest stays open on the purchase order.` },

  { slug: 'stock-does-not-match', category: 'Stock', sort: 30, roles: STOCK, keywords: 'stock mismatch difference reconciliation conflict negative missing ledger',
    titleEn: 'When stock does not match',
    bodyEn: `
Every unit is in a warehouse, on a van, or sold (less returns). When a number looks wrong:

1. Open **Stock Ledger** for the product. Each line shows what moved it, when and by whom.
2. Open **Stock Conflicts**: an offline sale larger than the van stock waits there for a decision.
3. Check **Returns**: goods not yet inspected are not back in stock.
4. Check load requests that were approved but not issued.

Correct a real difference with a stock adjustment and a reason. Never edit stock on the product itself: the app does not allow it, so the ledger stays complete.` },

  { slug: 'opening-balances', category: 'Setup', sort: 40, roles: ['ADMIN', 'ACCOUNTANT', 'WAREHOUSE'], keywords: 'opening balance start stock customer import go live migrate',
    titleEn: 'Entering opening stock and customer balances',
    bodyEn: `
Do this once, before the first sale.

1. Open **Opening Balances** and choose warehouse stock, van stock or customer balances.
2. Enter the lines or upload the template.
3. Submit it for approval.
4. A **different** person checks and approves it.

Nothing changes until step 4. Agree the totals with your old system before approving.` },

  { slug: 'approve-settlement', category: 'Office', sort: 10, roles: ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'], keywords: 'settlement approve variance cash short day end',
    titleEn: 'Checking and approving a settlement',
    bodyEn: `
1. Open **Settlements** and choose the salesman's day.
2. Compare expected and counted **cash**.
3. Compare expected and counted **stock**, product by product.
4. Read the reason for any variance. Ask before you approve.
5. Approve, or send it back.

Before approving, make sure the phone has nothing left to sync: a sale that arrives later changes the expected figures.` },

  { slug: 'approval-codes', category: 'Office', sort: 20, roles: ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'], keywords: 'approval code geofence credit limit exceeded over limit blocked customer exception override field control',
    titleEn: 'Giving a salesman an approval code',
    bodyEn: `
Use a code for one exception: checking in outside the shop's area, or an order over the credit limit.

1. Open **Field Control**.
2. Choose the type, the salesman and the customer. For credit, enter the highest amount allowed.
3. Create the code and read it to the salesman.

A code works once and expires. You can revoke an unused one. Every use is recorded.

If the same shop needs codes every week, its saved position is probably wrong: correct it on the customer.` },

  { slug: 'returns-and-credit-notes', category: 'Money', sort: 20, roles: [...OFFICE, 'WAREHOUSE'], keywords: 'return approve inspect credit note apply refund',
    titleEn: 'From return to credit note',
    bodyEn: `
1. A supervisor approves the return in **Returns**. A credit note is created, waiting for approval.
2. The storekeeper **inspects** the goods. Saleable units go back into stock; damaged ones do not.
3. The accountant approves the credit note in **Credit Notes**. Only now does the customer's balance fall.
4. Apply the credit to an open invoice, or leave it on the account.` },

  { slug: 'who-owes-money', category: 'Money', sort: 10, roles: OFFICE, keywords: 'receivables ageing aging balance statement outstanding overdue pdc unapplied',
    titleEn: 'Seeing what a customer owes',
    bodyEn: `
Open **Receivables** and choose the customer.

- **Invoices outstanding**: unpaid invoice amounts.
- **Unapplied receipts and credit notes**: money already received or credited but not yet matched to an invoice.
- **Net balance**: what the customer really owes.
- **PDC in hand**: cheques waiting for their date. They are shown but not deducted.
- **Ageing**: how old the debt is (0–30, 31–60, 61–90, over 90 days).` },

  { slug: 'vat-and-einvoicing', category: 'Money', sort: 30, roles: OFFICE, keywords: 'vat tax e-invoice einvoice asp trn fta uae xml archive',
    titleEn: 'VAT invoices and e-invoicing in the UAE',
    bodyEn: `
Every tax invoice shows the company name, address and TRN, the customer, each line with VAT, and the total. Prices are entered without VAT; the app adds it by product.

## E-invoicing
- The app prepares an e-invoice file for each invoice and credit note (**E-Invoicing (UAE)**).
- Sending them needs a contract with an accredited service provider (ASP) and the connection set up by your administrator.
- **Readiness** on that page lists what is missing.
- **Archive** downloads a period as one ZIP file. Keep tax records for the legal period.

Ask your tax adviser about your own deadline and obligations.` },

  { slug: 'add-products-and-prices', category: 'Setup', sort: 10, roles: ['ADMIN', 'ACCOUNTANT'], keywords: 'product add sku barcode price special customer pricing import category',
    titleEn: 'Adding products and prices',
    bodyEn: `
1. Open **Products → Add Product**. Enter the name, item code, barcode, price without VAT, and VAT rate.
2. To load many products at once, ask your IT team to use the ERP import. It can check a file and report problems without saving.
3. For one customer's own price, open **Customer Pricing**, choose the customer and product, and set the start date.

Always fill in the barcode: it is the fastest way to find a product on the phone. Stock is not typed here; use opening balances or goods receipt.` },

  { slug: 'add-customers-and-routes', category: 'Setup', sort: 20, roles: ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'], keywords: 'customer add credit limit territory route beat plan journey gps location assign salesman',
    titleEn: 'Adding customers and planning routes',
    bodyEn: `
1. Create the customer: name, TRN, phone, **credit limit** and credit days.
2. Set the **territory**. A salesman sees only the customers of his territory.
3. Set the shop's **GPS position** and check-in radius. Without a position, check-in cannot be verified.
4. Open **Journey Plans**, choose the salesman and add the shops for each weekday in visiting order.

A salesman can correct contact details. Credit terms, territory and position are changed by the office only, and each change is recorded.` },

  { slug: 'promotions', category: 'Setup', sort: 30, roles: ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'], keywords: 'promotion slab bundle discount offer free buy get',
    titleEn: 'Setting up promotions',
    bodyEn: `
Open **Promotions → Add**. The main types:

- **Percentage or amount off** a product or the order.
- **Buy X get Y** free.
- **Slab**: a bigger discount for a bigger quantity, for example 5% from 24 and 10% from 48.
- **Bundle**: a set of products for one price.

Set the dates and the products. The server works out promotions on every order, so a phone with an old copy cannot give a wrong discount.

Test a new promotion with one order before the start date reaches all salesmen.` },

  { slug: 'users-and-roles', category: 'Setup', sort: 50, roles: ['ADMIN'], keywords: 'user add role permission password leave employee remove access',
    titleEn: 'Users, roles and people who leave',
    bodyEn: `
- All accounts are under **Sales Executives**, whatever the role.
- Give each person their own account and the lowest role that lets them work.
- Changing a password or role signs that person out on every device.
- When someone leaves, delete the user the same day. Their history stays.
- Two people are needed for approvals. Do not let one person hold both accounts.` },

  { slug: 'printer-does-not-print', category: 'Problems', sort: 10, roles: FIELD, keywords: 'printer bluetooth print receipt not working pair paper',
    titleEn: 'The printer does not print', titleAr: 'الطابعة لا تطبع',
    bodyEn: `
1. Check that the printer is on, has paper and is charged.
2. Turn Bluetooth on in the phone settings and pair the printer.
3. Allow the Bluetooth permission for the app.
4. In the app, choose the printer again and print a test.
5. Restart the printer.

The sale is saved even if printing fails. Do not enter it again; open the order and print later, or let the office email the invoice.`,
    bodyAr: `
1. تأكد من تشغيل الطابعة وشحنها ووجود الورق.
2. فعّل البلوتوث من إعدادات الهاتف واقرن الطابعة.
3. اسمح للتطبيق باستخدام البلوتوث.
4. اختر الطابعة مرة أخرى داخل التطبيق وجرّب الطباعة.
5. أعد تشغيل الطابعة.

البيع محفوظ حتى لو فشلت الطباعة. لا تُدخله مرة أخرى، بل افتح الطلب واطبعه لاحقاً.` },

  { slug: 'report-a-problem', category: 'Problems', sort: 20, keywords: 'error problem bug support help request id contact',
    titleEn: 'Reporting a problem', titleAr: 'الإبلاغ عن مشكلة',
    bodyEn: `
Tell your administrator:

- What you were doing, and on which customer, order or invoice.
- What you expected and what happened instead.
- The exact message, or a screenshot.
- The time, and whether you were on the phone or the web.

If money or stock looks wrong, stop and report it before entering more documents for that customer.`,
    bodyAr: `
أخبر مدير النظام بما يلي:

- ماذا كنت تفعل، وعلى أي عميل أو طلب أو فاتورة.
- ماذا توقعت وماذا حدث.
- نص الرسالة أو صورة للشاشة.
- الوقت، وهل كنت على الهاتف أم الويب.

إذا بدا المبلغ أو المخزون غير صحيح فتوقف وأبلغ قبل إدخال مستندات أخرى.` },
];

// Arabic kept in its own file for the articles below
const arabic = require('./knowledgeBaseAr');
for (const a of module.exports.articles || module.exports) if (!a.bodyAr && arabic[a.slug]) [a.titleAr, a.bodyAr] = arabic[a.slug];
