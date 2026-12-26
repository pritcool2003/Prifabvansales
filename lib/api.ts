const SERVER_API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ||
  (process.env.NODE_ENV === 'production' ? 'https://your-production-api.com' : 'http://localhost:3001');
// Browser calls same-origin /api so auth cookies are set/cleared on the Next.js host (middleware reads them).
const API_BASE_URL = typeof window !== 'undefined' ? '' : SERVER_API_BASE_URL;

let csrfToken: string | null = null;

class ApiClient {
  private baseURL: string;

  constructor() { this.baseURL = API_BASE_URL; }

  // Single in-flight token fetch. Two concurrent first writes used to start two /api/auth/csrf calls; the second response
  // replaced the cookie, so the first request's header no longer matched ("CSRF validation failed"). M4.1.
  private csrfPromise: Promise<string> | null = null;
  private async getCsrfToken(): Promise<string> {
    if (csrfToken) return csrfToken;
    if (!this.csrfPromise) {
      this.csrfPromise = (async () => {
        const response = await fetch(`${this.baseURL}/api/auth/csrf`, { credentials: 'include', signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw new Error('Unable to initialize secure session');
        const data = await response.json();
        csrfToken = data.csrfToken;
        return csrfToken as string;
      })().finally(() => { this.csrfPromise = null; });
    }
    return this.csrfPromise;
  }

  /** A page of a list with the total row count (and per-status counts when the endpoint sends them). */
  async requestPage<T = any>(endpoint: string, options: RequestInit = {}): Promise<{ rows: T[]; total: number; counts: Record<string, number> | null }> {
    let total = 0; let counts: Record<string, number> | null = null;
    const data = await this.request(endpoint, options, (h) => {
      total = Number(h.get('X-Total-Count') || 0);
      try { counts = h.get('X-Status-Counts') ? JSON.parse(h.get('X-Status-Counts') as string) : null; } catch { counts = null; }
    });
    const rows = Array.isArray(data) ? data : [];
    return { rows, total: total || rows.length, counts };
  }

  public async request(endpoint: string, options: RequestInit = {}, onHeaders?: (headers: Headers) => void) {
    const url = `${this.baseURL}${endpoint}`;
    const method = (options.method || 'GET').toUpperCase();
    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
    const headers: HeadersInit = {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...options.headers,
    };
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !endpoint.startsWith('/api/auth/login')) {
      (headers as Record<string, string>)['X-CSRF-Token'] = await this.getCsrfToken();
    }

    try {
      let response = await fetch(url, { cache: 'no-store', ...options, headers, credentials: 'include', signal: options.signal || AbortSignal.timeout(30000) });
      if (response.status === 403 && !['GET', 'HEAD', 'OPTIONS'].includes(method) && !endpoint.startsWith('/api/auth/login')) {
        // The CSRF cookie expires after 15 minutes. The server checks it before running the handler, so nothing was
        // executed: fetch a fresh token and retry exactly once.
        const probe = await response.clone().json().catch(() => null);
        if (probe?.error === 'CSRF validation failed') {
          csrfToken = null;
          (headers as Record<string, string>)['X-CSRF-Token'] = await this.getCsrfToken();
          response = await fetch(url, { ...options, headers, credentials: 'include', signal: AbortSignal.timeout(30000) });
        }
      }
      if (response.status === 401) {
        csrfToken = null;
        // the customer portal (/portal) has its own sign-in; a missing staff session must not send customers to the staff login
        if (typeof window !== 'undefined' && !window.location.pathname.includes('/login') && !window.location.pathname.startsWith('/portal')) {
          // replace: Back must not return to a page that needs a login. The answer never arrives, so the page keeps its loading
          // state while the browser leaves, instead of flashing "Unable to load".
          window.location.replace('/login');
          return await new Promise<never>(() => undefined);
        }
        throw new Error('Authentication required - please log in again');
      }
      if (!response.ok) {
        let errorMessage = `HTTP ${response.status}`;
        let errorData: any = null;
        try { errorData = await response.json(); errorMessage = errorData.error || errorData.message || errorMessage; }
        catch { errorMessage = response.statusText || errorMessage; }
        // keep the structured error so forms can show field-level problems (code, details)
        throw Object.assign(new Error(errorMessage), { status: response.status, code: errorData?.code, details: errorData?.details });
      }
      onHeaders?.(response.headers);
      const contentType = response.headers.get('content-type');
      const text = await response.text();
      if (!contentType || !contentType.includes('application/json')) return text;
      return text ? JSON.parse(text) : null;
    } catch (error) {
      if (error instanceof Error) {
        if (error.name === 'AbortError' || error.name === 'TimeoutError') throw new Error('Request timeout - please check your connection and try again');
        if (error.message === 'Failed to fetch') throw new Error('Unable to connect to server - please ensure the backend server is running on port 3001.');
        throw error;
      }
      throw new Error('An unexpected error occurred');
    }
  }
  // Auth methods
  async login(email: string, password: string) {
    try {
      const response = await this.request('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });

      return response;
    } catch (error) {
      console.error('API login error:', error);
      throw error;
    }
  }

  async register(userData: any) {
    const response = await this.request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(userData),
    });

    return response;
  }

  async getCurrentUser() {
    return this.request('/api/auth/me');
  }

  async logout() {
    try {
      await this.request('/api/auth/logout', { method: 'POST' });
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      csrfToken = null;
      if (typeof window !== 'undefined') {
        window.location.replace('/login');
      }
    }
  }

  async getUsers(role?: string) {
    const params = role ? `?role=${role}` : '';
    return this.request(`/api/users${params}`);
  }

  // Dashboard
  async getDashboardStats() {
    return this.request('/api/dashboard/stats');
  }

  // Categories
  async getCategories() {
    return this.request('/api/categories');
  }

  async createCategory(categoryData: any) {
    return this.request('/api/categories', {
      method: 'POST',
      body: JSON.stringify(categoryData),
    });
  }

  async updateCategory(id: string, categoryData: any) {
    return this.request(`/api/categories/${id}`, {
      method: 'PUT',
      body: JSON.stringify(categoryData),
    });
  }

  async deleteCategory(id: string) {
    return this.request(`/api/categories/${id}`, {
      method: 'DELETE',
    });
  }

  // Products
  async getProducts() {
    return this.request('/api/products');
  }

  async getProduct(id: string) {
    return this.request(`/api/products/${id}`);
  }

  async createProduct(productData: any) {
    return this.request('/api/products', {
      method: 'POST',
      body: JSON.stringify(productData),
    });
  }

  async updateProduct(id: string, productData: any) {
    return this.request(`/api/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify(productData),
    });
  }

  async deleteProduct(id: string) {
    return this.request(`/api/products/${id}`, {
      method: 'DELETE',
    });
  }

  // Customers
  async getCustomers() {
    return this.request('/api/customers');
  }

  async getCustomer(id: string) {
    return this.request(`/api/customers/${id}`);
  }

  async generateCustomerCode() {
    return this.request('/api/customers/generate-code');
  }

  async createCustomer(customerData: any) {
    return this.request('/api/customers', {
      method: 'POST',
      body: JSON.stringify(customerData),
    });
  }

  async updateCustomer(id: string, customerData: any) {
    return this.request(`/api/customers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(customerData),
    });
  }

  async deleteCustomer(id: string) {
    return this.request(`/api/customers/${id}`, {
      method: 'DELETE',
    });
  }

  // Orders
  async getOrders() {
    return this.request('/api/orders');
  }

  async createOrder(orderData: any) {
    return this.request('/api/orders', {
      method: 'POST',
      body: JSON.stringify(orderData),
    });
  }

  async updateOrder(id: string, orderData: any) {
    return this.request(`/api/orders/${id}`, {
      method: 'PUT',
      body: JSON.stringify(orderData),
    });
  }

  async deleteOrder(id: string) {
    return this.request(`/api/orders/${id}`, {
      method: 'DELETE',
    });
  }

  // Invoice methods
  async createInvoiceFromOrder(orderId: string) {
    return this.request('/api/invoices/from-order', {
      method: 'POST',
      body: JSON.stringify({ order_id: orderId }),
    });
  }

  async getInvoices() {
    return this.request('/api/invoices');
  }

  async getInvoice(id: string) {
    return this.request(`/api/invoices/${id}`);
  }

  async updateInvoiceStatus(id: string, status: string) {
    return this.request(`/api/invoices/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    });
  }

  async getInvoicePrintData(id: string) {
    return this.request(`/api/invoices/${id}/print`);
  }

  // Delivery methods
  async createDelivery(invoiceId: string) {
    return this.request('/api/deliveries', {
      method: 'POST',
      body: JSON.stringify({ invoice_id: invoiceId }),
    });
  }

  async getDeliveries(filters?: any) {
    const params = new URLSearchParams(filters);
    return this.request(`/api/deliveries?${params}`);
  }

  async getDelivery(id: string) {
    return this.request(`/api/deliveries/${id}`);
  }

  async updateDelivery(id: string, data: any) {
    return this.request(`/api/deliveries/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async completeDelivery(id: string, formData: FormData) {
    return this.request(`/api/deliveries/${id}/complete`, {
      method: 'PUT',
      body: formData,
      headers: {}, // Let browser set content-type for FormData
    });
  }

  // Collection methods
  async createCollection(data: any) {
    return this.request('/api/collections', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getCollections(filters?: any) {
    const params = new URLSearchParams(filters);
    return this.request(`/api/collections?${params}`);
  }

  async getCustomerAging(customerId: string) {
    return this.request(`/api/customers/${customerId}/aging`);
  }

  async createTransfer(data: any) {
    return this.request('/api/warehouse/transfer', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // Purchase Orders
  async getSuppliers() {
    return this.request('/api/purchase-orders/suppliers');
  }

  async getSupplier(id: string) {
    return this.request(`/api/purchase-orders/suppliers/${id}`);
  }

  async createSupplier(data: any) {
    return this.request('/api/purchase-orders/suppliers', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateSupplier(id: string, data: any) {
    return this.request(`/api/purchase-orders/suppliers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async createPurchaseOrder(data: any) {
    return this.request('/api/purchase-orders', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // Route methods
  async createRoute(data: any) {
    return this.request('/api/routes', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getRoutes() {
    return this.request('/api/routes');
  }

  async getRoutePlan(id: string) {
    return this.request(`/api/routes/${id}/plan`);
  }

  async assignCustomerToRoute(routeId: string, data: any) {
    return this.request(`/api/routes/${routeId}/customers`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getTodaysRoute(weekday?: string) {
    const params = weekday ? `?weekday=${weekday}` : '';
    return this.request(`/api/routes/today${params}`);
  }
  // Van Stock methods
  async getVanStock(filters?: any) {
    const params = new URLSearchParams(filters);
    return this.request(`/api/van-stock?${params}`);
  }

  async updateVanStock(data: any) {
    return this.request('/api/van-stock', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // User Management methods
  async createUser(userData: any) {
    return this.request('/api/users', {
      method: 'POST',
      body: JSON.stringify(userData),
    });
  }

  async updateUser(userId: string, userData: any) {
    return this.request(`/api/users/${userId}`, {
      method: 'PUT',
      body: JSON.stringify(userData),
    });
  }

  async deleteUser(userId: string) {
    return this.request(`/api/users/${userId}`, {
      method: 'DELETE',
    });
  }

  async getUserById(userId: string) {
    return this.request(`/api/users/${userId}`);
  }

  // Tracking & Attendance
  async getLiveLocations() {
    return this.request('/api/tracking/live');
  }

  async checkIn(data: any) {
    return this.request('/api/attendance/check-in', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async checkOut(data: any) {
    return this.request('/api/attendance/check-out', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }
  // Sales Sessions
  async getSalesSessions() {
    return this.request('/api/sales-sessions');
  }

  async getSalesSession(id: string) {
    return this.request(`/api/sales-sessions/${id}`);
  }

  async startSalesSession(data: any) {
    return this.request('/api/sales-sessions/start', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // Sales Targets
  async getSalesTargets() {
    return this.request('/api/sales-targets');
  }

  async createSalesTarget(data: any) {
    return this.request('/api/sales-targets', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // Vehicles (Fleet Management)
  async getVehicles() {
    return this.request('/api/vehicles');
  }

  async getVehicle(id: string) {
    return this.request(`/api/vehicles/${id}`);
  }

  async createVehicle(data: any) {
    return this.request('/api/vehicles', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateVehicle(id: string, data: any) {
    return this.request(`/api/vehicles/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async deleteVehicle(id: string) {
    return this.request(`/api/vehicles/${id}`, {
      method: 'DELETE',
    });
  }

  // Van Transfers
  async getVanTransfers() {
    return this.request('/api/van-transfers');
  }

  async getVanTransfer(id: string) {
    return this.request(`/api/van-transfers/${id}`);
  }

  async createVanTransfer(data: any) {
    return this.request('/api/van-transfers', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateVanTransfer(id: string, data: any) {
    return this.request(`/api/van-transfers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async approveVanTransfer(id: string) {
    return this.request(`/api/van-transfers/${id}/approve`, {
      method: 'PUT',
    });
  }

  async rejectVanTransfer(id: string) {
    return this.request(`/api/van-transfers/${id}/reject`, {
      method: 'PUT',
    });
  }

  async completeVanTransfer(id: string) {
    return this.request(`/api/van-transfers/${id}/complete`, {
      method: 'PUT',
    });
  }

  async deleteVanTransfer(id: string) {
    return this.request(`/api/van-transfers/${id}`, {
      method: 'DELETE',
    });
  }

  // Credit Notes
  async getCreditNotes() {
    return this.request('/api/credit-notes');
  }

  async getCreditNote(id: string) {
    return this.request(`/api/credit-notes/${id}`);
  }

  /** M4.4.3: status transition (Approved | Rejected | Cancelled); the server decides whether it is allowed. */
  async updateCreditNoteStatus(id: string, status: string) {
    return this.request(`/api/credit-notes/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    });
  }

  /** M4.4.3: authoritative customer position (invoice outstanding, unapplied credit, net balance), computed by the server. */
  async getCustomerBalance(customerId: string) {
    return this.request(`/api/receivables/customers/${customerId}/balance`);
  }

  // Warehouse transfers (M4.4.4)
  async getWarehouseTransfers() {
    return this.request('/api/inventory/warehouse-transfers');
  }

  async getWarehouseTransfer(id: string) {
    return this.request(`/api/inventory/warehouse-transfers/${id}`);
  }

  /** `items[].receivedQty` is the CUMULATIVE received quantity of that line (server posts only the difference). */
  async receiveWarehouseTransfer(id: string, items: Array<{ itemId: string; receivedQty: number }>) {
    return this.request(`/api/inventory/warehouse-transfers/${id}/receive`, {
      method: 'POST',
      body: JSON.stringify({ items }),
    });
  }

  async resolveWarehouseTransfer(id: string, action: 'RETURN_TO_SOURCE' | 'WRITE_OFF', reason: string) {
    return this.request(`/api/inventory/warehouse-transfers/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ action, reason }),
    });
  }

  async getWarehouseTransferHistory(id: string) {
    return this.request(`/api/stock-ledger?reference_type=STOCK_TRANSFER&reference_id=${id}&limit=200`);
  }

  async createCreditNote(data: any) {
    return this.request('/api/credit-notes', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // Debit Notes
  async getDebitNotes() {
    return this.request('/api/debit-notes');
  }

  async getDebitNote(id: string) {
    return this.request(`/api/debit-notes/${id}`);
  }

  async createDebitNote(data: any) {
    return this.request('/api/debit-notes', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // Expenses
  async getExpenses() {
    return this.request('/api/expenses');
  }

  async getExpense(id: string) {
    return this.request(`/api/expenses/${id}`);
  }

  async createExpense(data: any) {
    return this.request('/api/expenses', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async approveExpense(id: string) {
    return this.request(`/api/expenses/${id}/approve`, {
      method: 'PUT',
    });
  }

  async rejectExpense(id: string, notes?: string) {
    return this.request(`/api/expenses/${id}/reject`, {
      method: 'PUT',
      body: JSON.stringify({ notes }),
    });
  }

  async reimburseExpense(id: string) {
    return this.request(`/api/expenses/${id}/reimburse`, {
      method: 'PUT',
    });
  }

  // Customer Pricing
  async getCustomerPricing() {
    return this.request('/api/customer-pricing');
  }

  async createCustomerPricing(data: any) {
    return this.request('/api/customer-pricing', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deleteCustomerPricing(id: string) {
    return this.request(`/api/customer-pricing/${id}`, {
      method: 'DELETE',
    });
  }

  // Discounts
  async getDiscounts() {
    return this.request('/api/discounts');
  }

  async createDiscount(data: any) {
    return this.request('/api/discounts', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deleteDiscount(id: string) {
    return this.request(`/api/discounts/${id}`, {
      method: 'DELETE',
    });
  }

  // Promotions
  async getPromotions() {
    return this.request('/api/promotions');
  }

  async createPromotion(data: any) {
    return this.request('/api/promotions', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deletePromotion(id: string) {
    return this.request(`/api/promotions/${id}`, {
      method: 'DELETE',
    });
  }

  // Journey Plans
  async getJourneyPlans() {
    return this.request('/api/journey-plans');
  }

  async getJourneyPlan(id: string) {
    return this.request(`/api/journey-plans/${id}`);
  }

  async createJourneyPlan(data: any) {
    return this.request('/api/journey-plans', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateJourneyPlan(id: string, data: any) {
    return this.request(`/api/journey-plans/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async deleteJourneyPlan(id: string) {
    return this.request(`/api/journey-plans/${id}`, {
      method: 'DELETE',
    });
  }

  // Route Optimization

  // Analytics
  async getSalesForecast() {
    return this.request('/api/analytics/forecast');
  }

  async getABCAnalysis() {
    return this.request('/api/analytics/abc');
  }

  async getSalesmanScores() {
    return this.request('/api/analytics/salesman-score');
  }

  // Settings
  async getCompanySettings() {
    return this.request('/api/settings/company').then((res: any) => res.data);
  }

  async updateCompanySettings(data: any) {
    return this.request('/api/settings/company', {
      method: 'PUT',
      body: JSON.stringify(data)
    }).then((res: any) => res.data);
  }

  async getAISettings() {
    return this.request('/api/settings/ai');
  }

  async updateAISettings(data: any) {
    return this.request('/api/settings/ai', {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  }
}

export const apiClient = new ApiClient();
export const api = apiClient; // Alias for backward compatibility
