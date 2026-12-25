/**
 * Which roles may open which page (2026-12-25). The server decides on every request; this list keeps menus free of pages that would
 * only answer "Insufficient permissions", and shows a clear message when such an address is opened directly.
 * A page that is not listed is open to every signed-in user. The longest matching address wins.
 */
type Role = 'ADMIN' | 'ACCOUNTANT' | 'SUPERVISOR' | 'WAREHOUSE' | 'AUDITOR' | 'SALESMAN';
const OFFICE: Role[] = ['ADMIN', 'ACCOUNTANT'];
const OVERSIGHT: Role[] = [...OFFICE, 'SUPERVISOR', 'AUDITOR'];
const MANAGERS: Role[] = [...OFFICE, 'SUPERVISOR'];
const BACKOFFICE: Role[] = [...OVERSIGHT, 'WAREHOUSE'];
const SALES: Role[] = [...OVERSIGHT, 'SALESMAN'];

const D = '/dashboard';
export const PAGE_ROLES: Record<string, Role[]> = {
  [`${D}/orders`]: SALES, [`${D}/orders/add`]: [...OFFICE, 'SALESMAN'], [`${D}/orders/ai-import`]: [...OFFICE, 'SALESMAN'],
  [`${D}/invoices`]: SALES, [`${D}/collections`]: SALES, [`${D}/collections/add`]: [...OFFICE, 'SALESMAN'], [`${D}/returns`]: SALES,
  [`${D}/settlements`]: [...MANAGERS, 'SALESMAN'], [`${D}/sync-issues`]: OFFICE,
  [`${D}/customers`]: [...MANAGERS, 'SALESMAN'], [`${D}/customers/add`]: [...OFFICE, 'SALESMAN'],
  [`${D}/sales-executives`]: ['ADMIN', 'ACCOUNTANT'], [`${D}/sales-executives/add`]: ['ADMIN'], [`${D}/sales-executives/edit`]: ['ADMIN'],
  [`${D}/sales-sessions`]: OVERSIGHT, [`${D}/sales-targets`]: OVERSIGHT, [`${D}/journey-plans`]: SALES, [`${D}/journey-plans/add`]: OFFICE, [`${D}/journey-plans/edit`]: OFFICE,
  [`${D}/routes`]: SALES, [`${D}/routes/add`]: OFFICE, [`${D}/routes/edit`]: OFFICE,
  [`${D}/products/add`]: OFFICE, [`${D}/products/edit`]: OFFICE, [`${D}/categories/add`]: OFFICE, [`${D}/categories/edit`]: OFFICE,
  [`${D}/van-stock/load-requests`]: [...MANAGERS, 'WAREHOUSE'], [`${D}/warehouse`]: BACKOFFICE,
  [`${D}/inventory`]: BACKOFFICE, [`${D}/inventory/stock-conflicts`]: OVERSIGHT, [`${D}/inventory/opening-balances`]: BACKOFFICE,
  [`${D}/suppliers`]: BACKOFFICE, [`${D}/purchase-orders`]: BACKOFFICE,
  [`${D}/credit-notes`]: OVERSIGHT, [`${D}/debit-notes`]: OVERSIGHT, [`${D}/receivables`]: SALES, [`${D}/expenses`]: [...OFFICE, 'SALESMAN'],
  [`${D}/customer-pricing`]: OFFICE, [`${D}/shelf-insights`]: OVERSIGHT, [`${D}/portal-accounts`]: MANAGERS,
  [`${D}/tracking`]: MANAGERS, [`${D}/field-control`]: OVERSIGHT, [`${D}/notifications`]: OVERSIGHT,
  [`${D}/compliance`]: [...OFFICE, 'AUDITOR'], [`${D}/e-invoicing`]: OVERSIGHT,
  [`${D}/analytics`]: OVERSIGHT, [`${D}/reports`]: OVERSIGHT,
  [`${D}/settings/company`]: OFFICE, [`${D}/settings/licence`]: ['ADMIN'], [`${D}/settings/demo-data`]: ['ADMIN'], [`${D}/settings/ai-config`]: ['ADMIN'],
  [`${D}/privacy`]: ['ADMIN'],
};
const KEYS = Object.keys(PAGE_ROLES).sort((a, b) => b.length - a.length);

export function roleMayOpen(path: string, role?: string | null): boolean {
  if (!role) return true; // still loading
  const key = KEYS.find((k) => path === k || path.startsWith(`${k}/`));
  return !key || (PAGE_ROLES[key] as string[]).includes(String(role).toUpperCase());
}
