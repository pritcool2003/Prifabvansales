const db=require('../database');const r=require('../services/receivables');(async()=>{
const c=await db.prisma.customer.findFirst({where:{customerCode:{endsWith:'-CUST'}}});
const cols=await db.prisma.collection.findMany({where:{customerId:c.id},select:{receiptNo:true,deletedAt:true,amount:true,allocations:{select:{amount:true,reversedAt:true,debitNoteId:true,invoice:{select:{invoiceNo:true}}}}},orderBy:{receiptNo:'asc'}});
console.log('COLS',JSON.stringify(cols.map(x=>[x.receiptNo,Number(x.amount),x.deletedAt?'REVERSED':'live',x.allocations.map(a=>[a.invoice&&a.invoice.invoiceNo||'DN',Number(a.amount),a.reversedAt?'rev':'act'])])));
const cn=await db.prisma.creditNoteAllocation.findMany({where:{creditNote:{customerId:c.id}},select:{amount:true,reversedAt:true,invoice:{select:{invoiceNo:true}}}});console.log('CNALLOC',JSON.stringify(cn.map(a=>[a.invoice.invoiceNo,Number(a.amount),a.reversedAt?'rev':'act'])));
const invs=await db.prisma.invoice.findMany({where:{order:{customerId:c.id}},select:{invoiceNo:true,status:true,grandTotal:true},orderBy:{invoiceNo:'asc'}});console.log('INV',JSON.stringify(invs.map(i=>[i.invoiceNo,i.status,Number(i.grandTotal)])));
const b=await r.getCustomerBalance(c.id);console.log('BAL',JSON.stringify({out:b.invoiceOutstanding,unapplied:b.unappliedOnAccount,cn:b.unappliedCreditNotes,dn:b.debitNotesOutstanding,net:b.netBalance,pdc:b.pdcInHand}));
console.log('RECON',JSON.stringify(await r.reconcileCustomers(c.id)).slice(0,100));
const au=await db.prisma.auditLog.groupBy({by:['action'],_count:{action:true},where:{action:{in:['COLLECTION_REVERSED','CREDIT_NOTE_APPLIED','ON_ACCOUNT_APPLIED','RECEIPT_POSTED','PDC_DEPOSITED','PDC_REALIZED','PDC_BOUNCED','PDC_RECEIPT_POSTED','PDC_RECEIPT_REVERSED','DEBIT_NOTE_CREATED_FOR_BOUNCE']}}});console.log('AUDIT',JSON.stringify(Object.fromEntries(au.map(a=>[a.action,a._count.action]))));
const pd=await db.prisma.pDC.findMany({where:{customerId:c.id},select:{chequeNo:true,status:true,amount:true}});console.log('PDC',JSON.stringify(pd.map(p=>[p.chequeNo.slice(-3),p.status,Number(p.amount)])));
process.exit(0)})()
