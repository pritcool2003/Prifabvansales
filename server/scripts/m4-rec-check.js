const db=require('../database');const L=require('../services/stockLedgerService');(async()=>{
const r=await db.prisma.stockReconciliation.findUnique({where:{id:'92f85126-2119-45e3-83be-dac977ddb9c6'}});
console.log('REC',r.status,r.varianceReason);
const p=await db.prisma.product.findFirst({where:{itemCode:{startsWith:'B4433290-C'}}});
console.log('VAN C',JSON.stringify((await db.prisma.vanStock.findMany({where:{productId:p.id}})).map(v=>v.quantity)));
console.log('INTEG C',JSON.stringify(await L.verifyInventoryIntegrity(db.prisma,{productId:p.id}).then(x=>[x.ok,x.driftTotal])));
const acct=await db.prisma.user.findUnique({where:{email:'m4.acct@example.com'}});
const a=await db.prisma.auditLog.findMany({where:{entityId:r.id},select:{action:true,userId:true}});console.log('AUDIT',JSON.stringify(a.map(x=>[x.action,x.userId===acct.id?'accountant':'other'])));process.exit(0)})()
