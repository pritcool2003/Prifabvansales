// Compares the bulk SQL outstanding with getCustomerBalance() per customer (scratch DBs only).
const db=require('../database');const r=require('../services/receivables');
(async()=>{const cs=await db.prisma.customer.findMany({select:{id:true},take:Number(process.argv[2]||300),orderBy:{createdAt:'desc'}});
const t=Date.now();const bulk=await r.getOutstandingByCustomer(cs.map(c=>c.id));const ms=Date.now()-t;let bad=0,nonzero=0;
for(const c of cs){const b=await r.getCustomerBalance(c.id);const x=bulk.get(c.id);if(Math.abs(b.netBalance-x.netBalance)>0.001||Math.abs(b.invoiceOutstanding-x.invoiceOutstanding)>0.001||Math.abs(b.unappliedOnAccount-x.unappliedOnAccount)>0.001||Math.abs(b.unappliedCreditNotes-x.unappliedCreditNotes)>0.001||Math.abs(b.debitNotesOutstanding-x.debitNotesOutstanding)>0.001){bad++;if(bad<4)console.log('MISMATCH',c.id,JSON.stringify(b).slice(0,200),JSON.stringify(x));}if(b.netBalance!==0)nonzero++;}
console.log(JSON.stringify({customers:cs.length,nonzero,mismatches:bad,bulkMs:ms}));process.exit(0)})()
