import { database } from '../database';
import Collection from '../database/models/Collection';
import CustomerVisit from '../database/models/CustomerVisit';
import ReturnItem from '../database/models/ReturnItem';
import SalesReturn from '../database/models/SalesReturn';
import Settlement from '../database/models/Settlement';
import StockCount from '../database/models/StockCount';

type ReturnLine = {
  productId: string;
  quantity: number;
  unitPrice?: number;
  price?: number;
  reason?: string;
  condition?: string;
};

type StockCountLine = {
  productId: string;
  productName?: string;
  expectedQty?: number;
  actualQty?: number;
  notes?: string;
};

export class FieldOperationsRepository {
  private collections = database.get<Collection>('collections');
  private returns = database.get<SalesReturn>('sales_returns');
  private returnItems = database.get<ReturnItem>('return_items');
  private visits = database.get<CustomerVisit>('customer_visits');
  private settlements = database.get<Settlement>('settlements');
  private stockCounts = database.get<StockCount>('stock_counts');

  async getCollections() {
    return this.collections.query().fetch();
  }

  async getReturns() {
    return this.returns.query().fetch();
  }

  async getSettlements() {
    return this.settlements.query().fetch();
  }

  // ---- M4.4.5B-S1: prepare* build the local record(s) WITHOUT saving them. syncEngine.queueWithRecords saves them together with the
  // queue row in one database batch, so a record can never exist without its queue row. The create* methods below are unchanged.

  prepareCollection(data: {
    clientRequestId: string;
    customerId: string;
    invoiceId: string;
    method: string;
    amount: number;
    refNo?: string;
    notes?: string;
    collectedAt?: string | Date;
  }) {
    const record = this.collections.prepareCreate((r) => {
      r.serverId = '';
      r.clientRequestId = data.clientRequestId;
      r.customerId = data.customerId;
      r.invoiceId = data.invoiceId;
      r.method = data.method;
      r.amount = data.amount;
      r.refNo = data.refNo;
      r.receiptNo = '';
      r.status = 'PENDING_SYNC';
      r.notes = data.notes;
      r.collectedAt = data.collectedAt ? new Date(data.collectedAt) : new Date();
    });
    return { recordId: record.id, models: [record] as any[] };
  }

  prepareReturn(data: {
    clientRequestId: string;
    customerId: string;
    orderId?: string;
    invoiceId?: string;
    reason?: string;
    notes?: string;
    photoUrl?: string;
    totalAmount: number;
    items: ReturnLine[];
  }) {
    const salesReturn = this.returns.prepareCreate((r) => {
      r.serverId = '';
      r.clientRequestId = data.clientRequestId;
      r.customerId = data.customerId;
      r.orderId = data.orderId;
      r.invoiceId = data.invoiceId;
      r.reason = data.reason;
      r.photoUrl = data.photoUrl;
      r.status = 'PENDING_SYNC';
      r.totalAmount = data.totalAmount;
      r.notes = data.notes;
    });
    const lines = data.items.map((item) => {
      const unitPrice = Number(item.unitPrice ?? item.price ?? 0);
      const quantity = Number(item.quantity || 0);
      return this.returnItems.prepareCreate((line) => {
        line.returnId = salesReturn.id;
        line.productId = item.productId;
        line.quantity = quantity;
        line.reason = item.reason || data.reason || 'Customer return';
        line.condition = item.condition || 'GOOD';
        line.price = unitPrice;
        line.total = quantity * unitPrice;
      });
    });
    return { recordId: salesReturn.id, models: [salesReturn, ...lines] as any[] };
  }

  prepareVisit(data: {
    clientRequestId: string;
    customerId: string;
    checkInTime?: string | Date;
    checkInLat?: number;
    checkInLng?: number;
    notes?: string;
  }) {
    const record = this.visits.prepareCreate((r) => {
      r.serverId = '';
      r.clientRequestId = data.clientRequestId;
      r.customerId = data.customerId;
      r.status = 'IN_PROGRESS';
      r.checkInTime = data.checkInTime ? new Date(data.checkInTime) : new Date();
      r.checkInLat = data.checkInLat;
      r.checkInLng = data.checkInLng;
      r.notes = data.notes;
    });
    return { recordId: record.id, models: [record] as any[] };
  }

  prepareSettlement(data: {
    clientRequestId: string;
    businessDate: string;
    expectedCash: number;
    actualCash: number;
    notes?: string;
    payload: any;
    stockCounts?: StockCountLine[];
  }) {
    const settlement = this.settlements.prepareCreate((r) => {
      r.serverId = '';
      r.clientRequestId = data.clientRequestId;
      r.businessDate = data.businessDate;
      r.status = 'PENDING_SYNC';
      r.expectedCash = data.expectedCash;
      r.actualCash = data.actualCash;
      r.cashVariance = data.actualCash - data.expectedCash;
      r.notes = data.notes;
      r.payload = JSON.stringify(data.payload);
    });
    const counts = (data.stockCounts || []).map((line) => {
      const expectedQty = Number(line.expectedQty || 0);
      const actualQty = Number(line.actualQty || 0);
      return this.stockCounts.prepareCreate((r) => {
        r.settlementId = settlement.id;
        r.productId = line.productId;
        r.productName = line.productName;
        r.expectedQty = expectedQty;
        r.actualQty = actualQty;
        r.variance = actualQty - expectedQty;
        r.notes = line.notes;
      });
    });
    return { recordId: settlement.id, models: [settlement, ...counts] as any[] };
  }

  async createCollection(data: {
    clientRequestId: string;
    customerId: string;
    invoiceId: string;
    method: string;
    amount: number;
    refNo?: string;
    notes?: string;
    collectedAt?: string | Date;
  }) {
    return database.write(async () => {
      return this.collections.create((record) => {
        record.serverId = '';
        record.clientRequestId = data.clientRequestId;
        record.customerId = data.customerId;
        record.invoiceId = data.invoiceId;
        record.method = data.method;
        record.amount = data.amount;
        record.refNo = data.refNo;
        record.receiptNo = '';
        record.status = 'PENDING_SYNC';
        record.notes = data.notes;
        record.collectedAt = data.collectedAt ? new Date(data.collectedAt) : new Date();
      });
    });
  }

  async createReturn(data: {
    clientRequestId: string;
    customerId: string;
    orderId?: string;
    invoiceId?: string;
    reason?: string;
    notes?: string;
    photoUrl?: string;
    totalAmount: number;
    items: ReturnLine[];
  }) {
    return database.write(async () => {
      const salesReturn = await this.returns.create((record) => {
        record.serverId = '';
        record.clientRequestId = data.clientRequestId;
        record.customerId = data.customerId;
        record.orderId = data.orderId;
        record.invoiceId = data.invoiceId;
        record.reason = data.reason;
        record.photoUrl = data.photoUrl;
        record.status = 'PENDING_SYNC';
        record.totalAmount = data.totalAmount;
        record.notes = data.notes;
      });

      const itemBatch = data.items.map((item) => {
        const unitPrice = Number(item.unitPrice ?? item.price ?? 0);
        const quantity = Number(item.quantity || 0);
        return this.returnItems.prepareCreate((line) => {
          line.returnId = salesReturn.id;
          line.productId = item.productId;
          line.quantity = quantity;
          line.reason = item.reason || data.reason || 'Customer return';
          line.condition = item.condition || 'GOOD';
          line.price = unitPrice;
          line.total = quantity * unitPrice;
        });
      });

      if (itemBatch.length > 0) {
        await database.batch(...itemBatch);
      }

      return salesReturn;
    });
  }

  async startVisit(data: {
    clientRequestId: string;
    customerId: string;
    checkInTime?: string | Date;
    checkInLat?: number;
    checkInLng?: number;
    notes?: string;
  }) {
    return database.write(async () => {
      return this.visits.create((record) => {
        record.serverId = '';
        record.clientRequestId = data.clientRequestId;
        record.customerId = data.customerId;
        record.status = 'IN_PROGRESS';
        record.checkInTime = data.checkInTime ? new Date(data.checkInTime) : new Date();
        record.checkInLat = data.checkInLat;
        record.checkInLng = data.checkInLng;
        record.notes = data.notes;
      });
    });
  }

  async completeVisit(clientRequestId: string, data: {
    checkOutTime?: string | Date;
    checkOutLat?: number;
    checkOutLng?: number;
    notes?: string;
  }) {
    const records = await this.visits.query().fetch();
    const visit = records.find((record) => record.clientRequestId === clientRequestId);
    if (!visit) throw new Error('Local visit not found');

    await database.write(async () => {
      await visit.update((record) => {
        record.status = 'COMPLETED';
        record.checkOutTime = data.checkOutTime ? new Date(data.checkOutTime) : new Date();
        record.checkOutLat = data.checkOutLat;
        record.checkOutLng = data.checkOutLng;
        record.notes = data.notes ?? record.notes;
      });
    });

    return visit;
  }

  async createSettlement(data: {
    clientRequestId: string;
    businessDate: string;
    expectedCash: number;
    actualCash: number;
    notes?: string;
    payload: any;
    stockCounts?: StockCountLine[];
  }) {
    return database.write(async () => {
      const settlement = await this.settlements.create((record) => {
        record.serverId = '';
        record.clientRequestId = data.clientRequestId;
        record.businessDate = data.businessDate;
        record.status = 'PENDING_SYNC';
        record.expectedCash = data.expectedCash;
        record.actualCash = data.actualCash;
        record.cashVariance = data.actualCash - data.expectedCash;
        record.notes = data.notes;
        record.payload = JSON.stringify(data.payload);
      });

      const stockBatch = (data.stockCounts || []).map((line) => {
        const expectedQty = Number(line.expectedQty || 0);
        const actualQty = Number(line.actualQty || 0);
        return this.stockCounts.prepareCreate((record) => {
          record.settlementId = settlement.id;
          record.productId = line.productId;
          record.productName = line.productName;
          record.expectedQty = expectedQty;
          record.actualQty = actualQty;
          record.variance = actualQty - expectedQty;
          record.notes = line.notes;
        });
      });

      if (stockBatch.length > 0) {
        await database.batch(...stockBatch);
      }

      return settlement;
    });
  }
}
