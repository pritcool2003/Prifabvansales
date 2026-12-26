'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/theme-toggle';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import {
  Store, Users, Package, ShoppingCart, TruckIcon, MapPin, Tag, Percent,
  FileText, CreditCard, DollarSign, BarChart3, Settings, LogOut, Menu,
  Home, Route, Truck, Receipt, FileX, FilePlus2, Target, Clock, Boxes,
  Building2, Building, ShoppingBag, Fuel, Shield, Languages,
  UserCheck, Navigation, ChevronDown, ChevronLeft, ChevronRight, Bell, Search,
  RotateCcw, Wallet, AlertTriangle, Banknote, ClipboardList, Globe,
  HelpCircle,
} from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { LanguageToggle } from '@/components/LanguageToggle';
import { apiClient } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useModules, pageAllowed } from '@/lib/modules';
import { translate } from '@/lib/i18n/translate';
import { roleMayOpen } from '@/lib/page-access';
import { PrivacyNoticeGate } from '@/components/privacy-notice';
import { ErrorBoundary } from '@/components/ui/error-boundary';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

const navigation = [
  {
    category: 'Operations',
    items: [
      { name: 'Dashboard', href: '/dashboard', icon: Home },
      { name: 'Orders', href: '/dashboard/orders', icon: ShoppingCart },
      { name: 'AI Order Import', href: '/dashboard/orders/ai-import', icon: FileText },
      { name: 'Invoices', href: '/dashboard/invoices', icon: FileText },
      { name: 'Deliveries', href: '/dashboard/deliveries', icon: Truck },
      { name: 'Collections', href: '/dashboard/collections', icon: CreditCard },
      { name: 'Returns', href: '/dashboard/returns', icon: RotateCcw },
      { name: 'Settlements', href: '/dashboard/settlements', icon: Wallet },
      { name: 'Sync Issues', href: '/dashboard/sync-issues', icon: AlertTriangle },
    ],
  },
  {
    category: 'Customers & Routes',
    items: [
      { name: 'Customers', href: '/dashboard/customers', icon: Users },
      { name: 'Sales Executives', href: '/dashboard/sales-executives', icon: UserCheck },
      { name: 'Sales Sessions', href: '/dashboard/sales-sessions', icon: Clock },
      { name: 'Sales Targets', href: '/dashboard/sales-targets', icon: Target },
      { name: 'Journey Plans', href: '/dashboard/journey-plans', icon: MapPin },
      { name: 'Beat Plans', href: '/dashboard/routes', icon: Route },
    ],
  },
  {
    category: 'Inventory',
    items: [
      { name: 'Products', href: '/dashboard/products', icon: Package },
      { name: 'Categories', href: '/dashboard/categories', icon: Boxes },
      { name: 'Van Stock', href: '/dashboard/van-stock', icon: TruckIcon },
      { name: 'Load Requests', href: '/dashboard/van-stock/load-requests', icon: ClipboardList },
      { name: 'Van Transfers', href: '/dashboard/van-transfers', icon: Receipt },
      { name: 'Warehouses', href: '/dashboard/warehouse', icon: Boxes },
      { name: 'Goods Receipts', href: '/dashboard/inventory/grn', icon: ClipboardList },
      { name: 'Order Fulfilment', href: '/dashboard/inventory/fulfillment', icon: TruckIcon },
      { name: 'Van Unload', href: '/dashboard/inventory/unload', icon: TruckIcon },
      { name: 'Reconciliation', href: '/dashboard/inventory/reconciliation', icon: ClipboardList },
      { name: 'Stock Conflicts', href: '/dashboard/inventory/stock-conflicts', icon: AlertTriangle },
      { name: 'Opening Balances', href: '/dashboard/inventory/opening-balances', icon: Package },
      { name: 'Stock Ledger', href: '/dashboard/inventory/ledger', icon: Receipt },
    ],
  },
  {
    category: 'Procurement',
    items: [
      { name: 'Suppliers', href: '/dashboard/suppliers', icon: Building },
      { name: 'Purchase Orders', href: '/dashboard/purchase-orders', icon: ShoppingBag },
    ],
  },
  {
    category: 'Finance',
    items: [
      { name: 'Credit Notes', href: '/dashboard/credit-notes', icon: FileX },
      { name: 'Debit Notes', href: '/dashboard/debit-notes', icon: FilePlus2 },
      { name: 'PDC', href: '/dashboard/collections/pdc', icon: Banknote },
      { name: 'Receivables', href: '/dashboard/receivables', icon: Wallet },
      { name: 'Expenses', href: '/dashboard/expenses', icon: Fuel },
    ],
  },
  {
    category: 'Commercial',
    items: [
      { name: 'Promotions', href: '/dashboard/promotions', icon: Tag },
      { name: 'Discounts', href: '/dashboard/discounts', icon: Percent },
      { name: 'Customer Pricing', href: '/dashboard/customer-pricing', icon: DollarSign },
      { name: 'Surveys & Audits', href: '/dashboard/surveys', icon: ClipboardList },
      { name: 'Customer Assets', href: '/dashboard/assets', icon: Boxes },
      { name: 'Shelf Insights', href: '/dashboard/shelf-insights', icon: BarChart3 },
      { name: 'Customer Contacts', href: '/dashboard/customer-contacts', icon: Building2 },
      { name: 'Customer Portal', href: '/dashboard/portal-accounts', icon: Globe },
    ],
  },
  {
    category: 'Fleet & Control',
    items: [
      { name: 'Live Tracking', href: '/dashboard/tracking', icon: Navigation },
      { name: 'Field Control', href: '/dashboard/field-control', icon: Shield },
      { name: 'Planned vs Actual Route', href: '/dashboard/route-compliance', icon: Navigation },
      { name: 'Messages', href: '/dashboard/messages', icon: ClipboardList },
      { name: 'Customer Notifications', href: '/dashboard/notifications', icon: FileText },
      { name: 'Fleet Management', href: '/dashboard/fleet-management', icon: Truck },
      { name: 'Compliance', href: '/dashboard/compliance', icon: Shield },
      { name: 'E-Invoicing (UAE)', href: '/dashboard/e-invoicing', icon: Shield },
    ],
  },
  {
    category: 'Insights & Settings',
    items: [
      { name: 'Analytics', href: '/dashboard/analytics', icon: BarChart3 },
      { name: 'Reports', href: '/dashboard/reports', icon: FileText },
      { name: 'Company Settings', href: '/dashboard/settings/company', icon: Settings },
      { name: 'Licence & Modules', href: '/dashboard/settings/licence', icon: Shield },
      { name: 'Privacy & Data (UAE)', href: '/dashboard/privacy', icon: Shield },
      { name: 'Demo Data', href: '/dashboard/settings/demo-data', icon: Boxes },
      { name: 'AI Configuration', href: '/dashboard/settings/ai-config', icon: Boxes },
      { name: 'Arabic Support', href: '/dashboard/arabic-support', icon: Languages },
      { name: 'Help', href: '/dashboard/help', icon: HelpCircle },
      { name: 'Profile', href: '/dashboard/profile', icon: Building2 },
    ],
  },
];

const salesmanCategories = ['Operations', 'Customers & Routes', 'Inventory', 'Finance', 'Insights & Settings'];
const salesmanItems = ['Dashboard', 'Orders', 'Invoices', 'Deliveries', 'Collections', 'Customers', 'Van Stock', 'Expenses', 'Profile', 'Help'];

type SearchResult = {
  id: string;
  label: string;
  description: string;
  href: string;
  icon: typeof Home;
  group: string;
};

type NotificationItem = {
  id: string;
  type: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  href: string;
  created_at: string;
  date?: string;
};

function normalizeList<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.data)) return record.data as T[];
    if (Array.isArray(record.items)) return record.items as T[];
    if (Array.isArray(record.customers)) return record.customers as T[];
    if (Array.isArray(record.orders)) return record.orders as T[];
  }
  return [];
}

function textValue(value: unknown) {
  return typeof value === 'string' ? value : '';
}

// Unified restrained accent for navigation (avoids rainbow category styling)
const NAV_ACCENT = 'var(--sb-accent)';
const NAV_CATEGORY_COLOR = 'var(--sb-text-faint)';

function Sidebar({ className, isCollapsed }: { className?: string; isCollapsed?: boolean }) {
  const pathname = usePathname();
  const { user, signOut } = useAuth();
  const [openCategories, setOpenCategories] = useState<string[]>(['Operations']);

  const moduleInfo = useModules();
  const visibleNavigation = useMemo(() => {
    const licensed = navigation
      .map(s => ({ ...s, items: s.items.filter(i => pageAllowed(i.href, moduleInfo) && roleMayOpen(i.href, user?.role)) }))
      .filter(s => s.items.length > 0);
    if (user?.role !== 'SALESMAN') return licensed;
    return licensed
      .filter(s => salesmanCategories.includes(s.category))
      .map(s => ({ ...s, items: s.items.filter(i => salesmanItems.includes(i.name)) }))
      .filter(s => s.items.length > 0);
  }, [user?.role, moduleInfo]);

  useEffect(() => {
    const activeSection = visibleNavigation.find(s =>
      s.items.some(i => pathname === i.href || (i.href !== '/dashboard' && pathname.startsWith(i.href)))
    );
    if (activeSection) {
      setOpenCategories(cur => (cur.includes(activeSection.category) ? cur : [...cur, activeSection.category]));
    }
  }, [pathname, visibleNavigation]);

  const toggleCategory = (category: string) => {
    if (isCollapsed) return;
    setOpenCategories(cur => cur.includes(category) ? cur.filter(c => c !== category) : [...cur, category]);
  };

  return (
    <>
      <style>{`
        .vs-sidebar {
          display: flex; flex-direction: column; height: 100%;
          background: var(--sb-bg);
          border-inline-end: 1px solid var(--sb-border);
          transition: width 0.2s ease;
          font-family: 'Inter', system-ui, sans-serif;
        }
        .vs-sidebar-logo {
          display: flex; align-items: center; gap: 10px;
          height: 60px; padding: 0 16px;
          border-bottom: 1px solid var(--sb-border);
          flex-shrink: 0;
        }
        .vs-sidebar-logo-icon {
          width: 32px; height: 32px; border-radius: 8px; flex-shrink: 0;
          background: var(--sb-logo-bg); color: var(--sb-logo-fg);
          display: flex; align-items: center; justify-content: center;
        }
        .vs-sidebar-logo-name { font-size: 14px; font-weight: 600; color: var(--sb-text-strong); letter-spacing: -0.01em; }
        .vs-sidebar-logo-sub  { font-size: 11px; color: var(--sb-text-faint); }

        .vs-sidebar-scroll { flex: 1; overflow-y: auto; padding: 12px 10px; }
        .vs-sidebar-scroll::-webkit-scrollbar { width: 5px; }
        .vs-sidebar-scroll::-webkit-scrollbar-track { background: transparent; }
        .vs-sidebar-scroll::-webkit-scrollbar-button { display: none; height: 0; width: 0; }
        .vs-sidebar-scroll::-webkit-scrollbar-thumb { background: var(--sb-scroll); border-radius: 999px; }
        .vs-sidebar-scroll::-webkit-scrollbar-thumb:hover { background: var(--sb-scroll-hover); }

        .vs-nav-section { margin-bottom: 6px; }
        .vs-nav-category-btn {
          display: flex; align-items: center; justify-content: space-between;
          width: 100%; padding: 6px 10px; margin-bottom: 2px;
          background: none; border: none; cursor: pointer; border-radius: 6px;
          transition: background 0.15s;
        }
        .vs-nav-category-btn:hover { background: var(--sb-hover); }
        .vs-nav-category-label {
          font-size: 10px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase;
        }
        .vs-nav-category-chevron {
          width: 12px; height: 12px; color: var(--sb-text-faint);
          transition: transform 0.2s;
        }
        .vs-nav-category-chevron.open { transform: rotate(180deg); }

        .vs-nav-items { display: flex; flex-direction: column; gap: 1px; margin-bottom: 6px; }
        .vs-nav-items.hidden { display: none; }

        .vs-nav-link {
          display: flex; align-items: center; gap: 10px;
          padding: 7px 10px; border-radius: 6px;
          font-size: 13px; font-weight: 500; color: var(--sb-text);
          text-decoration: none; transition: background 0.15s, color 0.15s;
          position: relative; overflow: hidden;
        }
        .vs-nav-link:hover { background: var(--sb-hover); color: var(--sb-text-strong); }
        .vs-nav-link.active { color: var(--sb-active-text); font-weight: 600; }
        .vs-nav-link.active::before {
          content: ''; position: absolute; inset-inline-start: 0; top: 20%; bottom: 20%;
          width: 2px; border-radius: 0 2px 2px 0;
        }
        .vs-nav-link-icon { width: 15px; height: 15px; flex-shrink: 0; opacity: 0.85; }

        .vs-nav-link.collapsed { justify-content: center; padding: 9px 0; }

        .vs-sidebar-footer {
          border-top: 1px solid var(--sb-border);
          padding: 10px 12px; flex-shrink: 0;
        }
        .vs-user-row {
          display: flex; align-items: center; gap: 10px; min-width: 0;
        }
        .vs-user-info { min-width: 0; flex: 1; }
        .vs-user-avatar {
          width: 30px; height: 30px; border-radius: 7px; flex-shrink: 0;
          background: var(--sb-raised); border: 1px solid var(--sb-raised-border);
          display: flex; align-items: center; justify-content: center;
          font-size: 12px; font-weight: 600; color: var(--sb-text-strong);
        }
        .vs-user-name { font-size: 12.5px; font-weight: 600; color: var(--sb-text-strong); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.3; }
        .vs-user-role { font-size: 11px; color: var(--sb-text-faint); text-transform: capitalize; line-height: 1.25; }
        .vs-signout-icon-btn {
          width: 30px; height: 30px; border-radius: 7px; flex-shrink: 0;
          background: none; border: none; cursor: pointer;
          display: flex; align-items: center; justify-content: center;
          color: var(--sb-text-faint); transition: background 0.15s, color 0.15s;
        }
        .vs-signout-icon-btn:hover { background: rgba(239,68,68,0.16); color: #FECACA; }
        .vs-topbar-lang-btn {
          height: 34px; padding: 0 10px; border-radius: 8px;
          background: none; border: 1px solid var(--vs-border); cursor: pointer;
          display: none; align-items: center; gap: 6px;
          color: var(--vs-text-muted); font-size: 12px; font-weight: 500;
          transition: background 0.15s, color 0.15s;
        }
        @media (min-width: 640px) {
          .vs-topbar-lang-btn { display: inline-flex; }
        }
        .vs-topbar-lang-btn:hover { background: var(--vs-hover); color: var(--vs-text); }

        /* Topbar */
        .vs-topbar {
          position: sticky; top: 0; z-index: 20;
          display: flex; align-items: center; justify-content: space-between;
          height: 60px; padding-block: 0; padding-inline-start: 64px; padding-inline-end: 24px;
          background: var(--vs-topbar);
          border-bottom: 1px solid var(--vs-border);
        }
        @media (min-width: 1024px) {
          .vs-topbar { padding-inline: 24px; }
        }
        .vs-desktop-sidebar {
          display: none;
        }
        @media (min-width: 1024px) {
          .vs-desktop-sidebar {
            display: flex; flex-direction: column;
            position: fixed; inset-block: 0; inset-inline-start: 0; z-index: 30;
            transition: width 0.2s ease-out;
          }
          .vs-content-wrap {
            padding-inline-start: 260px;
            transition: padding-inline-start 0.2s ease-out;
          }
          .vs-content-wrap.collapsed {
            padding-inline-start: 80px;
          }
        }
        .vs-topbar-left { display: flex; align-items: center; gap: 12px; }
        .vs-collapse-btn {
          width: 32px; height: 32px; border-radius: 6px;
          background: none; border: 1px solid var(--vs-border); cursor: pointer;
          display: none; align-items: center; justify-content: center;
          color: var(--vs-text-muted); transition: background 0.15s, color 0.15s;
        }
        /* Shown from 1024px only (these rules come after Tailwind, so its hidden/lg:flex classes alone do not apply). */
        @media (min-width: 1024px) { .vs-collapse-btn { display: flex; } }
        .vs-collapse-btn:hover { background: var(--vs-hover); color: var(--vs-text); }
        .vs-search-wrap {
          position: relative; display: none; align-items: center;
        }
        @media (min-width: 768px) { .vs-search-wrap { display: flex; } }
        .vs-search-icon { position: absolute; inset-inline-start: 11px; color: var(--vs-text-faint); width: 14px; height: 14px; }
        .vs-search-input {
          width: 300px; height: 34px;
          background: var(--vs-input-bg);
          border: 1px solid var(--vs-border);
          border-radius: 7px; color: var(--vs-text); font-size: 13px;
          padding-block: 0; padding-inline-start: 34px; padding-inline-end: 12px; outline: none;
          transition: border-color 0.15s;
        }
        .vs-search-input::placeholder { color: var(--vs-text-faint); }
        .vs-search-input:focus {
          border-color: var(--vs-accent);
        }
        .vs-search-panel {
          position: absolute; top: 44px; inset-inline-start: 0; width: min(460px, calc(100vw - 32px));
          max-height: 390px; overflow-y: auto; padding: 8px;
          background: var(--vs-surface); border: 1px solid var(--vs-border);
          border-radius: 10px; box-shadow: var(--vs-shadow);
        }
        .vs-search-empty {
          padding: 14px; color: var(--vs-text-subtle); font-size: 13px;
        }
        .vs-search-result {
          width: 100%; display: flex; align-items: center; gap: 10px;
          padding: 9px 10px; border: 0; border-radius: 8px; background: transparent;
          color: var(--vs-text); cursor: pointer; text-align: start;
        }
        .vs-search-result:hover, .vs-search-result:focus-visible {
          background: var(--vs-accent-soft); outline: none;
        }
        .vs-search-result-icon {
          width: 28px; height: 28px; border-radius: 7px; flex-shrink: 0;
          display: flex; align-items: center; justify-content: center;
          background: var(--vs-accent-soft); color: var(--vs-accent);
        }
        .vs-search-result-label { font-size: 13px; font-weight: 600; color: var(--vs-text); }
        .vs-search-result-meta { font-size: 11px; color: var(--vs-text-subtle); margin-top: 2px; }
        .vs-search-result-group {
          margin-inline-start: auto; font-size: 10px; color: var(--vs-text-subtle); text-transform: uppercase;
          letter-spacing: 0.06em;
        }
        .vs-topbar-right { display: flex; align-items: center; gap: 8px; }
        .vs-topbar-icon-btn {
          width: 34px; height: 34px; border-radius: 8px;
          background: none; border: 1px solid var(--vs-border); cursor: pointer;
          display: flex; align-items: center; justify-content: center;
          color: var(--vs-text-muted); transition: all 0.15s; position: relative;
        }
        .vs-topbar-icon-btn:hover { background: var(--vs-hover); color: var(--vs-text); }
        .vs-notif-dot {
          position: absolute; top: 3px; inset-inline-end: 3px;
          min-width: 15px; height: 15px; padding: 0 4px; border-radius: 999px;
          background: var(--vs-accent); border: 1.5px solid var(--vs-topbar);
          color: var(--vs-on-accent); font-size: 9px; font-weight: 700; line-height: 12px;
          display: flex; align-items: center; justify-content: center;
        }
        .vs-notif-wrap { position: relative; }
        .vs-notif-backdrop { position: fixed; inset: 0; } /* a tap outside closes the panel */
        .vs-notif-panel {
          position: absolute; inset-inline-end: 0; top: 42px; width: min(380px, calc(100vw - 32px));
          display: flex; flex-direction: column; max-height: min(480px, calc(100vh - 82px)); overflow: hidden;
          background: var(--vs-surface); border: 1px solid var(--vs-border);
          border-radius: 10px; box-shadow: var(--vs-shadow);
        }
        .vs-notif-header {
          display: flex; align-items: center; justify-content: space-between;
          padding: 12px 14px; border-bottom: 1px solid var(--vs-border);
        }
        .vs-notif-title { color: var(--vs-text); font-size: 13px; font-weight: 600; }
        .vs-notif-action {
          background: none; border: 0; color: var(--vs-accent); font-size: 11px; cursor: pointer;
          padding: 4px 0;
        }
        .vs-notif-action:hover { color: var(--vs-accent-hover); }
        .vs-notif-list { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 6px; }
        .vs-notif-item + .vs-notif-item { margin-top: 4px; }
        .vs-notif-item {
          width: 100%; border: 0; border-radius: 8px; background: transparent;
          display: flex; gap: 10px; padding: 10px; text-align: start; cursor: pointer;
          color: var(--vs-text);
        }
        .vs-notif-item:hover { background: var(--vs-hover); }
        .vs-notif-item.unread { background: var(--vs-accent-soft); }
        .vs-notif-item.unread:hover { background: var(--vs-accent-soft); }
        .vs-notif-severity {
          width: 8px; height: 8px; border-radius: 50%; margin-top: 5px; flex-shrink: 0;
          background: var(--vs-accent);
        }
        .vs-notif-severity.warning { background: #F59E0B; }
        .vs-notif-severity.critical { background: #EF4444; }
        .vs-notif-copy { min-width: 0; flex: 1; }
        .vs-notif-item-title { display: block; color: var(--vs-text); font-size: 13px; font-weight: 600; }
        .vs-notif-item-message { display: block; color: var(--vs-text-muted); font-size: 12px; margin-top: 2px; line-height: 1.35; }
        .vs-notif-item-time { display: block; color: var(--vs-text-faint); font-size: 10px; margin-top: 5px; }
        .vs-notif-empty {
          padding: 28px 14px; color: var(--vs-text-subtle); font-size: 13px; text-align: center;
        }
        .vs-user-wrap { position: relative; }
        .vs-user-chip {
          display: flex; align-items: center; gap: 9px;
          background: var(--vs-hover);
          border: 1px solid var(--vs-border);
          border-radius: 8px; padding: 5px 10px 5px 7px; cursor: pointer;
          transition: background 0.15s;
        }
        .vs-user-chip:hover { background: var(--vs-hover); }
        .vs-user-chip:focus-visible {
          outline: none; box-shadow: 0 0 0 2px var(--vs-accent-soft);
          border-color: var(--vs-accent);
        }
        .vs-chip-avatar {
          width: 26px; height: 26px; border-radius: 6px;
          background: var(--vs-raised); border: 1px solid var(--vs-raised-border);
          display: flex; align-items: center; justify-content: center;
          font-size: 11px; font-weight: 600; color: var(--vs-text); flex-shrink: 0;
        }
        .vs-chip-name { display: block; font-size: 12px; font-weight: 600; color: var(--vs-text); line-height: 1.25; }
        .vs-chip-role { display: block; font-size: 10px; color: var(--vs-text-subtle); text-transform: capitalize; line-height: 1.25; }
        .vs-status-dot {
          width: 6px; height: 6px; border-radius: 50%;
          background: #10B981; flex-shrink: 0;
        }
        .vs-user-menu {
          position: absolute; inset-inline-end: 0; top: 42px; width: 260px;
          background: var(--vs-surface); border: 1px solid var(--vs-border);
          border-radius: 10px; box-shadow: var(--vs-shadow);
          overflow: hidden;
        }
        .vs-user-menu-head {
          padding: 14px; border-bottom: 1px solid var(--vs-border);
        }
        .vs-user-menu-name { color: var(--vs-text); font-size: 13px; font-weight: 600; }
        .vs-user-menu-email { color: var(--vs-text-subtle); font-size: 12px; margin-top: 3px; word-break: break-word; }
        .vs-user-menu-status {
          display: flex; align-items: center; gap: 7px; margin-top: 10px;
          color: var(--vs-success-text); font-size: 11px; font-weight: 600;
        }
        .vs-user-menu-items { padding: 6px; }
        .vs-user-menu-item {
          width: 100%; display: flex; align-items: center; gap: 10px;
          padding: 8px 10px; border: 0; border-radius: 7px;
          background: transparent; color: var(--vs-text-muted); cursor: pointer;
          font-size: 13px; text-align: start;
        }
        .vs-user-menu-item:hover { background: var(--vs-hover); color: var(--vs-text); }
        .vs-user-menu-item.danger { color: var(--vs-danger-text); }
        .vs-user-menu-item.danger:hover { background: var(--vs-danger-soft); color: var(--vs-danger-text); }
        /* Phone: the bell is not at the screen edge, so a panel hung from it ran off the left side. Pin it to the screen instead. */
        @media (max-width: 639px) {
          .vs-notif-panel {
            position: fixed; top: 66px; inset-inline: 12px; width: auto;
            max-height: calc(100vh - 82px); max-height: calc(100dvh - 82px - env(safe-area-inset-bottom, 0px));
          }
          .vs-notif-header { flex-shrink: 0; }
          .vs-notif-item { padding: 12px 10px; }
          .vs-notif-title, .vs-notif-item-title { font-size: 14px; }
          .vs-notif-item-message { font-size: 13px; }
          .vs-notif-item-time { font-size: 12px; }
          .vs-notif-action { font-size: 13px; padding: 10px 0 10px 12px; }
        }
        .vs-notif-item-message { overflow-wrap: anywhere; }

        /* Main layout */
        .vs-app {
          min-height: 100vh;
          background: var(--vs-bg);
          font-family: 'Inter', system-ui, sans-serif;
        }
        .vs-main { min-height: calc(100vh - 60px); padding: 24px 28px; }
        .vs-page-transition {
          min-height: 100%;
          animation: vsPageIn 180ms ease-out both;
          will-change: opacity, transform;
        }
        @keyframes vsPageIn {
          from { opacity: 0; transform: translateY(7px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @media (prefers-reduced-motion: reduce) {
          .vs-page-transition { animation: none; }
        }
      `}</style>

      <aside
        className={cn(
          'vs-sidebar',
          isCollapsed ? 'w-20' : 'w-[260px]',
          className
        )}
      >
        {/* Logo */}
        <div className={cn('vs-sidebar-logo', isCollapsed && 'justify-center px-0')}>
          <div className="vs-sidebar-logo-icon">
            <Store size={18} color="currentColor" />
          </div>
          {!isCollapsed && (
            <div>
              <div className="vs-sidebar-logo-name">VanSales</div>
              <div className="vs-sidebar-logo-sub">Back Office</div>
            </div>
          )}
        </div>

        {/* Nav */}
        <div className="vs-sidebar-scroll">
          <nav>
            {visibleNavigation.map(section => {
              const color = NAV_ACCENT;
              const isOpen = isCollapsed || openCategories.includes(section.category);

              return (
                <div key={section.category} className="vs-nav-section">
                  {!isCollapsed && (
                    <button
                      type="button"
                      onClick={() => toggleCategory(section.category)}
                      className="vs-nav-category-btn"
                    >
                      <span className="vs-nav-category-label" style={{ color: NAV_CATEGORY_COLOR }}>{section.category}</span>
                      <ChevronDown className={cn('vs-nav-category-chevron', isOpen && 'open')} />
                    </button>
                  )}
                  {isOpen && (
                  <div className="vs-nav-items">
                    {section.items.map(item => {
                      const isActive = pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href));
                      const link = (
                        <Link
                          key={item.name}
                          href={item.href}
                          className={cn('vs-nav-link', isCollapsed && 'collapsed', isActive && 'active')}
                          style={isActive ? {
                            background: 'var(--sb-active-bg)',
                            '--active-color': color,
                          } as React.CSSProperties : undefined}
                        >
                          {isActive && (
                            <span
                              style={{
                                position: 'absolute', insetInlineStart: 0, top: '20%', bottom: '20%',
                                width: 3, borderRadius: '0 2px 2px 0',
                                background: color,
                              }}
                            />
                          )}
                          <item.icon
                            className="vs-nav-link-icon"
                            style={{ color: isActive ? color : undefined }}
                          />
                          {!isCollapsed && item.name}
                        </Link>
                      );

                      if (!isCollapsed) return link;
                      return (
                        <Tooltip key={item.name} delayDuration={120}>
                          <TooltipTrigger asChild>{link}</TooltipTrigger>
                          <TooltipContent side="right">{item.name}</TooltipContent>
                        </Tooltip>
                      );
                    })}
                  </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        {/* Footer */}
        <div className="vs-sidebar-footer">
          {isCollapsed ? (
            <div className="flex justify-center">
              <button
                type="button"
                className="vs-signout-icon-btn"
                onClick={signOut}
                title="Sign Out"
                aria-label="Sign Out"
              >
                <LogOut size={15} />
              </button>
            </div>
          ) : (
            <div className="vs-user-row">
              <Link href="/dashboard/profile" className="vs-user-row flex-1 no-underline" title="View profile">
                <div className="vs-user-avatar">{user?.email?.[0]?.toUpperCase() || 'U'}</div>
                <div className="vs-user-info">
                  <div className="vs-user-name" title={user?.full_name || (user as any)?.name || user?.email || undefined}>
                    {user?.full_name || (user as any)?.name || user?.email}
                  </div>
                  <div className="vs-user-role">{user?.role?.toLowerCase()}</div>
                </div>
              </Link>
              <button
                type="button"
                className="vs-signout-icon-btn"
                onClick={signOut}
                title="Sign Out"
                aria-label="Sign Out"
              >
                <LogOut size={15} />
              </button>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}

function Topbar({ isCollapsed, onToggleSidebar }: { isCollapsed: boolean; onToggleSidebar: () => void }) {
  const { user, signOut } = useAuth();
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [found, setFound] = useState<any>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notificationReadIds, setNotificationReadIds] = useState<string[]>([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const notificationStorageKey = `vansales.notifications.read.${user?.id || user?.email || 'guest'}`;

  const moduleInfo = useModules();
  const visibleNavigation = useMemo(() => {
    const licensed = navigation
      .map(s => ({ ...s, items: s.items.filter(i => pageAllowed(i.href, moduleInfo) && roleMayOpen(i.href, user?.role)) }))
      .filter(s => s.items.length > 0);
    if (user?.role !== 'SALESMAN') return licensed;
    return licensed
      .filter(s => salesmanCategories.includes(s.category))
      .map(s => ({ ...s, items: s.items.filter(i => salesmanItems.includes(i.name)) }))
      .filter(s => s.items.length > 0);
  }, [user?.role, moduleInfo]);

  useEffect(() => {
    const term = searchQuery.trim();
    if (!isSearchOpen || term.length < 2) { setFound(null); return; }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      apiClient.request(`/api/search?q=${encodeURIComponent(term)}`)
        .then((r: any) => { if (!cancelled) setFound({ term, ...r }); })
        .catch(() => { if (!cancelled) setFound({ term, products: [], customers: [], orders: [], invoices: [], articles: [] }); });
    }, 200);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [isSearchOpen, searchQuery]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const stored = localStorage.getItem(notificationStorageKey);
      setNotificationReadIds(stored ? JSON.parse(stored) : []);
    } catch {
      setNotificationReadIds([]);
    }
  }, [notificationStorageKey]);

  const loadNotifications = async () => {
    setNotificationsLoading(true);
    try {
      const response = await apiClient.request('/api/notifications');
      setNotifications(normalizeList<NotificationItem>(response?.notifications || response));
    } catch (error) {
      console.error('Failed to load notifications:', error);
      setNotifications([]);
    } finally {
      setNotificationsLoading(false);
    }
  };

  useEffect(() => {
    loadNotifications();
    const timer = window.setInterval(loadNotifications, 60000);
    return () => window.clearInterval(timer);
  }, []);

  const searchResults = useMemo<SearchResult[]>(() => {
    const term = searchQuery.trim().toLowerCase();
    if (!term) return [];

    const moduleResults = visibleNavigation
      .flatMap(section => section.items.map(item => ({ section, item })))
      .filter(({ section, item }) =>
        [item.name, section.category, translate(item.name), translate(section.category)].some((x) => x.toLowerCase().includes(term))
      )
      .map(({ section, item }) => ({
        id: `module-${item.href}`,
        label: item.name,
        description: section.category,
        href: item.href,
        icon: item.icon,
        group: 'Module',
      }));

    const f = found || {};
    const rows = (list: any[], group: string, icon: any, make: (x: any) => [string, string, string]): SearchResult[] => (list || []).map((x) => {
      const [name, description, href] = make(x);
      return { id: `${group}-${x.id || x.slug}`, label: name, description, href, icon, group };
    });
    return [
      ...rows(f.products, 'Product', Package, (p) => [p.name, [p.itemCode, `AED ${Number(p.price).toFixed(2)}`].filter(Boolean).join(' · '), `/dashboard/products/view/${p.id}`]),
      ...rows(f.customers, 'Customer', Users, (c) => [c.name, [c.customerCode, c.phone].filter(Boolean).join(' · ') || 'Customer', `/dashboard/customers/view/${c.id}`]),
      ...rows(f.orders, 'Order', ShoppingCart, (o) => [o.orderNumber, o.customer?.name || '', `/dashboard/orders/view/${o.id}`]),
      ...rows(f.invoices, 'Invoice', FileText, (i) => [i.invoiceNo, i.order?.customer?.name || '', `/dashboard/invoices/${i.id}`]),
      ...moduleResults.slice(0, 4),
      ...rows(f.articles, 'Help', HelpCircle, (k) => [k.titleEn, k.category, `/dashboard/help/${k.slug}`]),
    ];
  }, [found, searchQuery, visibleNavigation]);

  const goToResult = (result: SearchResult) => {
    setSearchQuery('');
    setIsSearchOpen(false);
    router.push(result.href);
  };

  const persistReadIds = (ids: string[]) => {
    const uniqueIds = Array.from(new Set(ids));
    setNotificationReadIds(uniqueIds);
    if (typeof window !== 'undefined') {
      localStorage.setItem(notificationStorageKey, JSON.stringify(uniqueIds));
    }
  };

  useEffect(() => {
    if (!notificationsOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setNotificationsOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [notificationsOpen]);

  const markNotificationRead = (id: string) => {
    if (!notificationReadIds.includes(id)) persistReadIds([...notificationReadIds, id]);
  };

  const markAllNotificationsRead = () => {
    persistReadIds(notifications.map(notification => notification.id));
  };

  const unreadNotifications = notifications.filter(notification => !notificationReadIds.includes(notification.id));

  const openNotification = (notification: NotificationItem) => {
    markNotificationRead(notification.id);
    setNotificationsOpen(false);
    router.push(notification.href);
  };

  const openUserRoute = (href: string) => {
    setUserMenuOpen(false);
    router.push(href);
  };

  const timeAgo = (dateString: string) => {
    const seconds = Math.max(0, Math.floor((Date.now() - new Date(dateString).getTime()) / 1000));
    if (seconds < 60) return 'Just now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(dateString).toLocaleDateString('en-AE', { day: '2-digit', month: 'short' });
  };

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (searchResults.length > 0) goToResult(searchResults[0]);
  };

  return (
    <header className="vs-topbar">
      <div className="vs-topbar-left">
        <button className="vs-collapse-btn hidden lg:flex" onClick={onToggleSidebar} aria-label="Toggle sidebar">
          {isCollapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
        <form className="vs-search-wrap hidden md:flex" onSubmit={handleSearchSubmit}>
          <Search className="vs-search-icon" />
          <input
            className="vs-search-input"
            placeholder="Search products, customers, orders, help"
            aria-label="Search dashboard"
            value={searchQuery}
            onChange={(event) => {
              setSearchQuery(event.target.value);
              setIsSearchOpen(true);
            }}
            onFocus={() => setIsSearchOpen(true)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setIsSearchOpen(false);
              if (event.key === 'Enter' && searchResults.length > 0) {
                event.preventDefault();
                goToResult(searchResults[0]);
              }
            }}
          />
          {isSearchOpen && searchQuery.trim() && (
            <div className="vs-search-panel" onMouseDown={(event) => event.preventDefault()}>
              {searchResults.length > 0 ? searchResults.map(result => (
                <button
                  key={result.id}
                  type="button"
                  className="vs-search-result"
                  onClick={() => goToResult(result)}
                >
                  <span className="vs-search-result-icon">
                    <result.icon size={15} />
                  </span>
                  <span>
                    <span className="vs-search-result-label">{result.label}</span>
                    <span className="vs-search-result-meta">{result.description}</span>
                  </span>
                  <span className="vs-search-result-group">{result.group}</span>
                </button>
              )) : (
                <div className="vs-search-empty">{searchQuery.trim().length < 2 ? 'Type at least two letters' : found?.term === searchQuery.trim() ? 'No matches found' : 'Searching…'}</div>
              )}
            </div>
          )}
        </form>
      </div>
      <div className="vs-topbar-right">
        <LanguageToggle className="vs-topbar-lang-btn hidden sm:inline-flex" />
        <button type="button" className="vs-topbar-icon-btn" aria-label="Help" title="Help" onClick={() => router.push('/dashboard/help')}><HelpCircle size={16} /></button>
        <ThemeToggle className="vs-topbar-icon-btn" />
        <div className="vs-notif-wrap">
          <button
            className="vs-topbar-icon-btn"
            aria-label="Notifications"
            aria-expanded={notificationsOpen}
            onClick={() => {
              setNotificationsOpen(open => !open);
              setUserMenuOpen(false);
              if (!notificationsOpen) loadNotifications();
            }}
          >
            <Bell size={16} />
            {unreadNotifications.length > 0 && (
              <span className="vs-notif-dot" dir="ltr">{unreadNotifications.length > 9 ? '9+' : unreadNotifications.length}</span>
            )}
          </button>
          {notificationsOpen && <div className="vs-notif-backdrop" aria-hidden="true" onClick={() => setNotificationsOpen(false)} />}
          {notificationsOpen && (
            <div className="vs-notif-panel" role="dialog" aria-label="Notifications">
              <div className="vs-notif-header">
                <div>
                  <div className="vs-notif-title">Notifications</div>
                  <div className="vs-notif-item-time">{unreadNotifications.length} unread</div>
                </div>
                {notifications.length > 0 && (
                  <button type="button" className="vs-notif-action" onClick={markAllNotificationsRead}>
                    Mark all read
                  </button>
                )}
              </div>
              <div className="vs-notif-list">
                {notificationsLoading && notifications.length === 0 ? (
                  <div className="vs-notif-empty">Loading notifications...</div>
                ) : notifications.length === 0 ? (
                  <div className="vs-notif-empty">No notifications right now</div>
                ) : notifications.map(notification => {
                  const isUnread = !notificationReadIds.includes(notification.id);
                  return (
                    <button
                      key={notification.id}
                      type="button"
                      className={cn('vs-notif-item', isUnread && 'unread')}
                      onClick={() => openNotification(notification)}
                    >
                      <span className={cn('vs-notif-severity', notification.severity)} />
                      <span className="vs-notif-copy">
                        <span className="vs-notif-item-title">{notification.title}</span>
                        <span className="vs-notif-item-message">{notification.message}</span>
                        <span className="vs-notif-item-time">{timeAgo(notification.created_at)}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        <div className="vs-user-wrap">
          <button
            type="button"
            className="vs-user-chip"
            aria-label="Account menu"
            aria-expanded={userMenuOpen}
            onClick={() => {
              setUserMenuOpen(open => !open);
              setNotificationsOpen(false);
            }}
          >
            <span className="vs-status-dot" />
            <span className="vs-chip-avatar">{user?.email?.[0]?.toUpperCase() || 'U'}</span>
            <span className="hidden sm:flex flex-col text-left">
              <span className="vs-chip-name">{user?.full_name || (user as any)?.name || user?.username || user?.email || 'User'}</span>
              <span className="vs-chip-role">{user?.role?.toLowerCase()}</span>
            </span>
            <ChevronDown size={13} className={cn('text-slate-500 transition-transform', userMenuOpen && 'rotate-180')} />
          </button>
          {userMenuOpen && (
            <div className="vs-user-menu">
              <div className="vs-user-menu-head">
                <div className="vs-user-menu-name">{user?.full_name || (user as any)?.name || user?.username || 'Admin User'}</div>
                <div className="vs-user-menu-email">{user?.email}</div>
                <div className="vs-user-menu-status">
                  <span className="vs-status-dot" />
                  Online now
                </div>
              </div>
              <div className="vs-user-menu-items">
                <button type="button" className="vs-user-menu-item" onClick={() => openUserRoute('/dashboard/profile')}>
                  <Building2 size={15} />
                  Profile
                </button>
                <button type="button" className="vs-user-menu-item" onClick={() => openUserRoute('/dashboard/settings/company')}>
                  <Settings size={15} />
                  Company Settings
                </button>
                <button type="button" className="vs-user-menu-item danger" onClick={signOut}>
                  <LogOut size={15} />
                  Sign Out
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const pathname = usePathname();
  useEffect(() => { setSidebarOpen(false); }, [pathname]); // phone: the menu closes once a page is chosen
  const layoutModules = useModules();
  const { user } = useAuth();
  const loadNotice = useMemo(() => () => apiClient.request('/api/privacy/notice'), []);
  const acceptNotice = useMemo(() => (version: number, language: 'en' | 'ar') => apiClient.request('/api/privacy/accept', { method: 'POST', body: JSON.stringify({ version, language, channel: 'WEB' }) }), []);

  return (
    <TooltipProvider>
      <div className="vs-app">
        {/* Mobile drawer */}
        <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
          <SheetTrigger asChild>
            <Button
              variant="outline"
              className="fixed start-4 top-3 z-40 lg:hidden border-[var(--vs-border)] bg-[var(--vs-topbar)] hover:bg-[var(--vs-raised)]"
              size="icon"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5 text-[var(--vs-text-muted)]" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="w-[260px] p-0 bg-[var(--sb-bg)] border-[var(--sb-border)]">
            <Sidebar />
          </SheetContent>
        </Sheet>

        {/* Desktop sidebar */}
        <div
          className={cn(
            'vs-desktop-sidebar',
            isCollapsed ? 'w-20' : 'w-[260px]'
          )}
        >
          <Sidebar isCollapsed={isCollapsed} />
        </div>

        {/* Main content */}
        <div className={cn('vs-content-wrap', isCollapsed && 'collapsed')}>
          <Topbar isCollapsed={isCollapsed} onToggleSidebar={() => setIsCollapsed(c => !c)} />
          <main className="vs-main">
            <PrivacyNoticeGate load={loadNotice} accept={acceptNotice} />
            <div key={pathname} className="vs-page-transition">
              <ErrorBoundary>
                {!roleMayOpen(pathname || '', user?.role) ? (
                  <div className="p-6" data-testid="no-access">
                    <h1 className="text-2xl font-semibold text-foreground">You do not have access to this page</h1>
                    <p className="text-muted-foreground mt-2">Ask your administrator if you need it for your work.</p>
                  </div>
                ) : pageAllowed(pathname || '', layoutModules) ? children : (
                  <div className="p-6" data-testid="module-not-licensed">
                    <h1 className="text-2xl font-bold text-foreground">Not included in your licence</h1>
                    <p className="text-muted-foreground mt-2">This module is switched off for this installation. Your administrator can see the licensed modules under Licence &amp; Modules.</p>
                  </div>
                )}
              </ErrorBoundary>
            </div>
          </main>
        </div>
      </div>
    </TooltipProvider>
  );
}
