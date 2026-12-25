import { Platform } from 'react-native';
import { apiClient } from './api';
import { isExpoGo } from '../utils/runtime';

export const isMobilePreviewRuntime = Platform.OS === 'web' || isExpoGo;

export interface FieldSession {
  user: any;
  assignedVan: any | null;
  activeShift: any | null;
  runtime?: {
    productionStorage: string;
    browserPreview: string;
  };
}

export interface FieldDataSource {
  getSession(): Promise<FieldSession>;
  getDashboard(): Promise<any>;
  getCustomers(): Promise<any[]>;
  getOrders(): Promise<any[]>;
  /** an order as this phone holds it, for orders not yet sent or without a connection */
  getLocalOrder(localId: string): Promise<any | null>;
  getProducts(): Promise<any[]>;
  getVanStock(params?: { vanId?: string }): Promise<{ data: any[]; assignedVan?: any | null }>;
  getTodayRoute(): Promise<any>;
  getInvoices(): Promise<any[]>;
  getCollections(): Promise<any[]>;
  getDeliveries(): Promise<any[]>;
  getReturns(): Promise<any[]>;
  getExpenses(): Promise<any[]>;
  getPerformance(): Promise<any>;
  getSyncStatus(): Promise<{ pending: number; retrying: number; failed: number; conflicts?: number; lastSyncAt?: string | number | null }>;
  syncNow(): Promise<void>;
}

const unwrapData = (response: any) => {
  if (Array.isArray(response)) return response;
  if (Array.isArray(response?.data)) return response.data;
  return [];
};

class OnlineFieldDataSource implements FieldDataSource {
  async getSession() {
    return apiClient.request('/mobile/session', { retries: 0 });
  }

  async getDashboard() {
    return apiClient.request('/mobile/dashboard');
  }

  async getCustomers() {
    return unwrapData(await apiClient.request('/mobile/customers'));
  }

  async getOrders() {
    return unwrapData(await apiClient.request('/mobile/orders'));
  }

  async getLocalOrder() {
    return null;
  }

  async getProducts() {
    return unwrapData(await apiClient.request('/mobile/products'));
  }

  async getVanStock(params?: { vanId?: string }) {
    const query = params?.vanId ? `?vanId=${encodeURIComponent(params.vanId)}` : '';
    const response = await apiClient.request(`/mobile/van-stock${query}`);
    return {
      ...response,
      data: unwrapData(response),
    };
  }

  async getTodayRoute() {
    return apiClient.request('/mobile/route/today');
  }

  async getInvoices() {
    return unwrapData(await apiClient.request('/mobile/invoices'));
  }

  async getCollections() {
    return unwrapData(await apiClient.request('/mobile/collections'));
  }

  async getDeliveries() {
    return unwrapData(await apiClient.request('/mobile/deliveries'));
  }

  async getReturns() {
    return unwrapData(await apiClient.request('/mobile/returns'));
  }

  async getExpenses() {
    return unwrapData(await apiClient.request('/mobile/expenses'));
  }

  async getPerformance() {
    return apiClient.request('/mobile/performance');
  }

  async getSyncStatus() {
    return {
      pending: 0,
      retrying: 0,
      failed: 0,
      conflicts: 0,
      lastSyncAt: new Date().toISOString(),
    };
  }

  async syncNow() {
    await apiClient.request('/sync/bootstrap', { retries: 0 });
  }
}

class NativeOfflineFieldDataSource implements FieldDataSource {
  private online = new OnlineFieldDataSource();

  private getSyncEngine() {
    return require('./syncEngine').syncEngine;
  }

  private getCustomerRepo() {
    const { CustomerRepository } = require('../repositories/CustomerRepository');
    return new CustomerRepository();
  }

  private getOrderRepo() {
    const { OrderRepository } = require('../repositories/OrderRepository');
    return new OrderRepository();
  }

  private getProductRepo() {
    const { ProductRepository } = require('../repositories/ProductRepository');
    return new ProductRepository();
  }

  private getFieldOpsRepo() {
    const { FieldOperationsRepository } = require('../repositories/FieldOperationsRepository');
    return new FieldOperationsRepository();
  }

  /**
   * The server's list (with receipt numbers, office decisions and customer names) plus the records that still wait on this phone.
   * Without a connection: everything this phone holds, with customer names from the local customer list.
   */
  private async withLocal(online: () => Promise<any[]>, local: any[]) {
    let server: any[] | null = null;
    try { server = await online(); } catch { server = null; }
    const known = new Set((server || []).flatMap((r: any) => [r.id, r.clientRequestId]).filter(Boolean));
    const mine = local.filter((r: any) => (server ? !r.serverId && !known.has(r.clientRequestId) : true));
    if (!mine.length) return server || [];
    const names = new Map<string, string>();
    for (const c of await this.getCustomerRepo().getAll()) { names.set(c.id, c.name); if (c.serverId) names.set(c.serverId, c.name); }
    const rows = mine.map((r: any) => ({
      ...r._raw, id: r.id, customerId: r.customerId, customerName: names.get(r.customerId), invoiceId: r.invoiceId, amount: r.amount, totalAmount: r.totalAmount, method: r.method,
      receiptNo: r.receiptNo || (r.serverId ? '' : 'Waiting to sync'), refNo: r.refNo, reason: r.reason, notes: r.notes, status: r.status, collectedAt: r.collectedAt, createdAt: r.createdAt, unsynced: !r.serverId,
    }));
    return [...rows, ...(server || [])];
  }

  async getSession() {
    return this.online.getSession();
  }

  async getDashboard() {
    return this.online.getDashboard();
  }

  async getCustomers() {
    return this.getCustomerRepo().getAll();
  }

  async getOrders() {
    return this.getOrderRepo().getAll();
  }

  async getLocalOrder(localId: string) {
    const order = await this.getOrderRepo().getById(localId);
    if (!order) return null;
    const [lines, customers, products] = await Promise.all([order.orderItems.fetch(), this.getCustomerRepo().getAll(), this.getProductRepo().getAll()]);
    const nameOf = (rows: any[], id: string) => rows.find((r) => r.id === id || r.serverId === id);
    return {
      id: order.serverId || order.id, orderNumber: order.orderNumber, customerId: order.customerId, customerName: nameOf(customers, order.customerId)?.name, status: order.status, paymentStatus: order.paymentStatus,
      totalAmount: order.totalAmount, orderDate: order.orderDate, deliveryDate: order.deliveryDatePlanned, notes: order.notes,
      orderItems: lines.map((l: any) => { const p = nameOf(products, l.productId); return { id: l.id, productId: l.productId, productName: p?.name, sku: p?.sku, quantity: l.quantity, unitPrice: l.unitPrice, totalPrice: l.totalPrice }; }),
    };
  }

  async getProducts() {
    return this.getProductRepo().getAll();
  }

  async getVanStock(params?: { vanId?: string }) {
    return this.online.getVanStock(params);
  }

  async getTodayRoute() {
    return this.online.getTodayRoute();
  }

  async getInvoices() {
    return this.online.getInvoices();
  }

  async getCollections() {
    return this.withLocal(() => this.online.getCollections(), await this.getFieldOpsRepo().getCollections());
  }

  async getDeliveries() {
    return this.online.getDeliveries();
  }

  async getReturns() {
    return this.withLocal(() => this.online.getReturns(), await this.getFieldOpsRepo().getReturns());
  }

  async getExpenses() {
    return this.online.getExpenses();
  }

  async getPerformance() {
    return this.online.getPerformance();
  }

  async getSyncStatus() {
    return this.getSyncEngine().getStatus();
  }

  async syncNow() {
    await this.getSyncEngine().sync();
  }
}

export const onlineFieldDataSource = new OnlineFieldDataSource();
export const nativeOfflineFieldDataSource = new NativeOfflineFieldDataSource();
export const fieldDataSource: FieldDataSource = isMobilePreviewRuntime
  ? onlineFieldDataSource
  : nativeOfflineFieldDataSource;
