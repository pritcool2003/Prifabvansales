'use client';

/**
 * Customer B2B ordering portal (competitor coverage, 2026-12-24): home with banners, promotions and credit; catalogue with the
 * customer's own prices; cart and order placement (orders arrive at the office as PENDING); order history; invoices with
 * outstanding amounts; order templates and recurring orders. Separate sign-in from staff (portal accounts).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PrivacyNoticeGate } from '@/components/privacy-notice';

type Tab = 'home' | 'catalog' | 'cart' | 'orders' | 'templates' | 'invoices';
let csrf: string | null = null;

async function api(path: string, options: RequestInit = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(options.headers as any) };
  if (method !== 'GET') {
    if (!csrf) csrf = (await (await fetch('/api/auth/csrf', { credentials: 'include' })).json()).csrfToken;
    headers['X-CSRF-Token'] = csrf as string;
  }
  const r = await fetch(path, { ...options, method, headers, credentials: 'include' });
  const body = await r.json().catch(() => null);
  if (!r.ok) { const e: any = new Error(body?.error || `Request failed (${r.status})`); e.status = r.status; e.code = body?.code; throw e; }
  return body;
}
const aed = (n: any) => `AED ${Number(n || 0).toFixed(2)}`;

export default function PortalPage() {
  const [me, setMe] = useState<any>(null);
  const portalNotice = useCallback(() => api('/api/portal/privacy/notice'), []); // eslint-disable-line react-hooks/exhaustive-deps
  const portalAccept = useCallback((version: number, language: 'en' | 'ar') => api('/api/portal/privacy/accept', { method: 'POST', body: JSON.stringify({ version, language }) }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [checking, setChecking] = useState(true);
  const [tab, setTab] = useState<Tab>('home');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [login, setLogin] = useState({ email: '', password: '' });
  const [pw, setPw] = useState({ current: '', next: '' });
  const [home, setHome] = useState<any>(null);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState('');
  const [orders, setOrders] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  const loadMe = useCallback(async () => {
    try { setMe(await api('/api/portal/me')); } catch { setMe(null); } finally { setChecking(false); }
  }, []);
  useEffect(() => { loadMe(); }, [loadMe]);

  const load = useCallback(async (t: Tab) => {
    setError('');
    try {
      if (t === 'home') setHome(await api('/api/portal/home'));
      if (t === 'catalog' || t === 'cart') setCatalog(await api(`/api/portal/catalog${search ? `?search=${encodeURIComponent(search)}` : ''}`));
      if (t === 'orders') setOrders(await api('/api/portal/orders'));
      if (t === 'templates') { setTemplates(await api('/api/portal/templates')); if (!catalog.length) setCatalog(await api('/api/portal/catalog')); }
      if (t === 'invoices') setInvoices(await api('/api/portal/invoices'));
    } catch (e: any) { setError(e.message); if (e.status === 401) setMe(null); }
  }, [search, catalog.length]);
  useEffect(() => { if (me && !me.mustChangePassword) load(tab); }, [me, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const byId = useMemo(() => Object.fromEntries(catalog.map((p) => [p.id, p])), [catalog]);
  const cartLines = Object.entries(cart).filter(([, q]) => q > 0).map(([id, q]) => ({ product: byId[id], productId: id, quantity: q }));
  const cartTotal = cartLines.reduce((s, l) => s + (l.product?.unitPrice || 0) * l.quantity, 0);
  const setQty = (id: string, q: number) => setCart((c) => ({ ...c, [id]: Math.max(0, Math.floor(q || 0)) }));

  const doLogin = async () => {
    setBusy(true); setError('');
    try { await api('/api/portal/auth/login', { method: 'POST', body: JSON.stringify(login) }); await loadMe(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const logout = async () => { await api('/api/portal/auth/logout', { method: 'POST', body: '{}' }).catch(() => undefined); setMe(null); };
  const changePassword = async () => {
    setBusy(true); setError('');
    try { await api('/api/portal/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: pw.current, newPassword: pw.next }) }); await loadMe(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const placeOrder = async () => {
    setBusy(true); setError('');
    try {
      const o = await api('/api/portal/orders', { method: 'POST', body: JSON.stringify({ clientRequestId: `web-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, items: cartLines.map(({ productId, quantity }) => ({ productId, quantity })), notes }) });
      setCart({}); setNotes(''); setNotice(`Order ${o.orderNumber} received. We will confirm it shortly.`); setTab('orders');
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const saveTemplate = async () => {
    const name = window.prompt('Template name'); if (!name) return;
    try { await api('/api/portal/templates', { method: 'POST', body: JSON.stringify({ name, items: cartLines.map(({ productId, quantity }) => ({ productId, quantity })) }) }); setNotice('Template saved'); } catch (e: any) { setError(e.message); }
  };
  const applyTemplate = (t: any) => { const next: Record<string, number> = {}; (t.items || []).forEach((i: any) => { next[i.productId] = i.quantity; }); setCart(next); setTab('cart'); };
  const reorder = (o: any) => { const next: Record<string, number> = {}; (o.orderItems || []).filter((i: any) => !i.isFreeGood).forEach((i: any) => { next[i.productId] = (next[i.productId] || 0) + i.quantity; }); setCart(next); setTab('cart'); };
  const schedule = async (t: any) => {
    const frequency = (window.prompt('How often? WEEKLY, BIWEEKLY or MONTHLY', 'WEEKLY') || '').toUpperCase(); if (!frequency) return;
    const startDate = window.prompt('First order date (YYYY-MM-DD, from tomorrow)'); if (!startDate) return;
    try { await api('/api/portal/recurring', { method: 'POST', body: JSON.stringify({ templateId: t.id, frequency, startDate }) }); setNotice('Recurring order scheduled'); load('templates'); } catch (e: any) { setError(e.message); }
  };
  const stop = async (id: string) => { try { await api(`/api/portal/recurring/${id}/stop`, { method: 'POST', body: '{}' }); load('templates'); } catch (e: any) { setError(e.message); } };

  // explicit colours: the staff app's global dark theme would otherwise make text near-white on these light surfaces
  const box = 'rounded-lg border border-slate-200 bg-white p-4 text-slate-900 shadow-sm';
  const btn = 'rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
  const input = 'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400';

  if (checking) return <main className="min-h-screen bg-slate-50 p-8 text-sm text-slate-500">Loading…</main>;
  if (!me) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4 text-slate-900">
        <div className={`${box} w-full max-w-sm space-y-3`}>
          <h1 className="text-xl font-bold">Customer ordering portal</h1>
          <p className="text-sm text-slate-500">Sign in with the account your supplier created for you.</p>
          <input className={input} placeholder="Email" value={login.email} onChange={(e) => setLogin({ ...login, email: e.target.value })} />
          <input className={input} type="password" placeholder="Password" value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && doLogin()} />
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button className={`${btn} w-full`} onClick={doLogin} disabled={busy}>Sign in</button>
        </div>
      </main>
    );
  }
  if (me.mustChangePassword) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4 text-slate-900">
        <div className={`${box} w-full max-w-sm space-y-3`}>
          <h1 className="text-xl font-bold">Choose a new password</h1>
          <p className="text-sm text-slate-500">At least 10 characters, with letters and digits.</p>
          <input className={input} type="password" placeholder="Temporary password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          <input className={input} type="password" placeholder="New password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button className={`${btn} w-full`} onClick={changePassword} disabled={busy}>Save password</button>
        </div>
      </main>
    );
  }

  const TABS: [Tab, string][] = [['home', 'Home'], ['catalog', 'Catalogue'], ['cart', `Cart (${cartLines.length})`], ['orders', 'Orders'], ['templates', 'Templates'], ['invoices', 'Invoices']];
  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <PrivacyNoticeGate load={portalNotice} accept={portalAccept} />
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3">
        <div><div className="font-bold">{me.customerName}</div><div className="text-xs text-slate-500">{me.name} · {me.email}</div></div>
        <button className="text-sm text-slate-600 underline" onClick={logout}>Sign out</button>
      </header>
      <nav className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-4">
        {TABS.map(([k, label]) => <button key={k} onClick={() => { setTab(k); setNotice(''); }} className={`whitespace-nowrap px-3 py-2 text-sm font-medium ${tab === k ? 'border-b-2 border-blue-600 text-blue-700' : 'text-slate-600'}`}>{label}</button>)}
      </nav>
      <section className="mx-auto max-w-5xl space-y-4 p-4">
        {notice && <div className="rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</div>}
        {error && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

        {tab === 'home' && home && (<>
          {home.banners.map((b: any) => <div key={b.id} className="rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 p-5 text-white"><div className="text-lg font-bold">{b.title}</div>{b.body && <div className="text-sm opacity-90">{b.body}</div>}</div>)}
          <div className="grid gap-4 md:grid-cols-3">
            <div className={box}><div className="text-xs text-slate-500">Balance</div><div className="text-xl font-bold">{aed(home.credit.balance)}</div></div>
            <div className={box}><div className="text-xs text-slate-500">Credit limit</div><div className="text-xl font-bold">{home.credit.limit ? aed(home.credit.limit) : 'Not set'}</div></div>
            <div className={box}><div className="text-xs text-slate-500">Available to order</div><div className="text-xl font-bold">{home.credit.available === null ? '-' : aed(home.credit.available)}</div></div>
          </div>
          {home.deliveryWindow && <div className={box}><span className="text-sm">Delivery window: {home.deliveryWindow.from && home.deliveryWindow.to ? `${home.deliveryWindow.from}-${home.deliveryWindow.to}` : 'any time'}{home.deliveryWindow.days ? `, ${home.deliveryWindow.days}` : ''}</span></div>}
          <div className={box}>
            <div className="mb-2 font-semibold">Current promotions</div>
            {home.promotions.length ? home.promotions.map((p: any) => <div key={p.id} className="border-t py-2 text-sm">{p.name}{p.endDate ? ` · until ${new Date(p.endDate).toLocaleDateString()}` : ''}</div>) : <div className="text-sm text-slate-500">No promotions right now.</div>}
          </div>
          {home.lastOrder && <button className={btn} onClick={() => { reorder(home.lastOrder); load('cart'); }}>Repeat my last order ({home.lastOrder.orderNumber})</button>}
        </>)}

        {(tab === 'catalog') && (<>
          <div className="flex gap-2"><input className={input} placeholder="Search products" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load('catalog')} /><button className={btn} onClick={() => load('catalog')}>Search</button></div>
          <div className="grid gap-3 md:grid-cols-2">
            {catalog.map((p) => (
              <div key={p.id} className={`${box} flex items-center justify-between gap-3`}>
                <div><div className="font-medium">{p.name}</div><div className="text-xs text-slate-500">{p.itemCode}</div>
                  <div className="text-sm">{p.orderable ? <>{aed(p.unitPrice)} {p.specialPrice && <span className="ml-1 rounded bg-green-100 px-1 text-xs text-green-700">your price</span>}</> : <span className="text-slate-500">Price on request</span>}<span className="text-xs text-slate-400"> excl. VAT</span></div></div>
                {p.orderable && <input type="number" min={0} className="w-20 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-slate-900" value={cart[p.id] || ''} placeholder="Qty" onChange={(e) => setQty(p.id, Number(e.target.value))} />}
              </div>
            ))}
          </div>
        </>)}

        {tab === 'cart' && (<>
          {!cartLines.length && <div className="text-sm text-slate-500">Your cart is empty. Add products from the catalogue.</div>}
          {cartLines.map((l) => (
            <div key={l.productId} className={`${box} flex items-center justify-between`}>
              <div><div className="font-medium">{l.product?.name || 'Product'}</div><div className="text-xs text-slate-500">{l.product ? aed(l.product.unitPrice) : ''} each</div></div>
              <div className="flex items-center gap-2"><input type="number" min={0} className="w-20 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-slate-900" value={l.quantity} onChange={(e) => setQty(l.productId, Number(e.target.value))} /><span className="w-28 text-right text-sm">{aed((l.product?.unitPrice || 0) * l.quantity)}</span></div>
            </div>
          ))}
          {!!cartLines.length && (<>
            <div className="text-right text-sm">Subtotal {aed(cartTotal)} <span className="text-slate-500">(VAT and promotions are applied on confirmation)</span></div>
            <textarea className={input} placeholder="Notes for this order (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
            <div className="flex gap-2"><button className={btn} onClick={placeOrder} disabled={busy}>Place order</button><button className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm text-slate-800" onClick={saveTemplate}>Save as template</button></div>
          </>)}
        </>)}

        {tab === 'orders' && orders.map((o) => (
          <div key={o.id} className={box}>
            <div className="flex items-center justify-between"><div className="font-semibold">{o.orderNumber}</div><span className="rounded bg-slate-100 px-2 py-0.5 text-xs">{o.status}</span></div>
            <div className="text-xs text-slate-500">{new Date(o.createdAt).toLocaleString()} · {aed(o.totalAmount)} incl. VAT</div>
            <div className="mt-2 text-sm">{o.orderItems.map((i: any) => `${i.product?.name} × ${i.quantity}${i.isFreeGood ? ' (free)' : ''}`).join(', ')}</div>
            <button className="mt-2 text-sm text-blue-700 underline" onClick={() => { reorder(o); load('cart'); }}>Order again</button>
          </div>
        ))}

        {tab === 'templates' && templates.map((t) => (
          <div key={t.id} className={box}>
            <div className="flex items-center justify-between"><div className="font-semibold">{t.name}</div><div className="flex gap-2"><button className="text-sm text-blue-700 underline" onClick={() => applyTemplate(t)}>Use</button><button className="text-sm text-blue-700 underline" onClick={() => schedule(t)}>Repeat automatically</button></div></div>
            <div className="text-sm text-slate-600">{(t.items || []).map((i: any) => `${byId[i.productId]?.name || 'Product'} × ${i.quantity}`).join(', ')}</div>
            {(t.recurring || []).filter((r: any) => r.isActive).map((r: any) => <div key={r.id} className="mt-1 text-xs">Repeats {r.frequency.toLowerCase()}, next on {r.nextRunDate} · <button className="underline" onClick={() => stop(r.id)}>stop</button></div>)}
          </div>
        ))}
        {tab === 'templates' && !templates.length && <div className="text-sm text-slate-500">No templates yet. Build a cart and choose “Save as template”.</div>}

        {tab === 'invoices' && (
          <div className={box}>
            <table className="w-full text-sm"><thead><tr className="text-left text-slate-500"><th>Invoice</th><th>Date</th><th className="text-right">Total</th><th className="text-right">Paid</th><th className="text-right">Outstanding</th></tr></thead>
              <tbody>{invoices.map((i) => <tr key={i.id} className="border-t"><td className="py-1">{i.invoiceNo}</td><td>{new Date(i.createdAt).toLocaleDateString()}</td><td className="text-right">{aed(i.grandTotal)}</td><td className="text-right">{aed(i.paid)}</td><td className="text-right font-semibold">{aed(i.outstanding)}</td></tr>)}</tbody></table>
            {!invoices.length && <div className="text-sm text-slate-500">No invoices yet.</div>}
          </div>
        )}
      </section>
    </main>
  );
}
