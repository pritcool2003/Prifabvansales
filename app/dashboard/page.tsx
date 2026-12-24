'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ShoppingCart, DollarSign, Target, CreditCard, MapPin, TruckIcon,
  ArrowUpRight, AlertCircle, RefreshCw, Package, Truck,
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/components/providers/auth-provider';
import { useCurrency } from '@/components/providers/currency-provider';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import { LiveMapWidget } from '@/components/dashboard/live-map-widget';
import { RealTimeTickerWidget } from '@/components/dashboard/real-time-ticker-widget';
import { SalesLeaderboardWidget } from '@/components/dashboard/sales-leaderboard-widget';
import { ErrorBoundary } from '@/components/ui/error-boundary';

type DashboardStats = {
  totalCustomers?: number;
  totalProducts?: number;
  totalOrders?: number;
  activeOrders?: number;
  pendingOrders?: number;
  completedOrders?: number;
  totalRevenue?: number;
  completionRate?: number;
  totalVans?: number;
  activeVans?: number;
  todaysVisits?: number;
  todaysSales?: number;
  todaysCollections?: number;
  recentOrders?: any[];
  lowStockProducts?: any[];
};

type RevenuePoint = {
  name: string;
  date: string;
  value: number;
};

// Flat semantic icon accents for metric cards (no glows or blur orbs)
const metricConfigs = {
  emerald: { border: '#252A31', icon: '#10B981', badge: 'rgba(16,185,129,0.12)' },
  blue:    { border: '#252A31', icon: '#14B8A6', badge: 'rgba(20,184,166,0.12)' },
  violet:  { border: '#252A31', icon: '#9BA3AE', badge: 'rgba(155,163,174,0.12)' },
  amber:   { border: '#252A31', icon: '#F59E0B', badge: 'rgba(245,158,11,0.12)' },
};

function MetricCard({
  title, value, helper, helperUp = true, icon: Icon, tone = 'blue',
}: {
  title: string; value: string | number; helper: string;
  helperUp?: boolean; icon: React.ElementType;
  tone?: keyof typeof metricConfigs;
}) {
  const cfg = metricConfigs[tone];
  return (
    <div
      style={{
        background: '#171A1E',
        border: `1px solid ${cfg.border}`,
        borderRadius: 10,
        padding: '18px 20px',
      }}
      className="vs-metric-card"
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <span style={{ fontSize: 12, fontWeight: 500, color: '#8B949E' }}>{title}</span>
        <span style={{
          width: 30, height: 30, borderRadius: 7,
          background: cfg.badge,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <Icon size={15} color={cfg.icon} />
        </span>
      </div>
      <div style={{ fontSize: 24, fontWeight: 600, color: '#E9EDF1', marginBottom: 4, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em' }}>
        {value}
      </div>
      <div style={{ fontSize: 12, color: helperUp ? '#8B949E' : '#F59E0B' }}>
        {helper}
      </div>
    </div>
  );
}

function QuickActionCard({ label, href, icon: Icon, color }: { label: string; href: string; icon: React.ElementType; color: string }) {
  return (
    <Link
      href={href}
      style={{
        display: 'flex', alignItems: 'center', gap: 12,
        background: 'rgba(255,255,255,0.03)',
        border: '1px solid rgba(255,255,255,0.07)',
        borderRadius: 12, padding: '14px 16px',
        textDecoration: 'none', transition: 'all 0.2s',
        color: '#94a3b8', fontSize: 14, fontWeight: 500,
      }}
      className="vs-quick-action"
    >
      <span style={{
        width: 34, height: 34, borderRadius: 9,
        background: `${color}18`,
        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
      }}>
        <Icon size={15} color={color} />
      </span>
      {label}
      <ArrowUpRight size={13} style={{ marginLeft: 'auto', color: '#334155' }} />
      <style>{`
        .vs-quick-action:hover {
          background: rgba(255,255,255,0.06);
          border-color: rgba(255,255,255,0.12);
          color: #e2e8f0;
          transform: translateX(3px);
        }
      `}</style>
    </Link>
  );
}

function DashboardSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <div style={{ height: 60, background: 'rgba(255,255,255,0.04)', borderRadius: 12, animation: 'pulse 2s infinite' }} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
        {[0,1,2,3].map(i => (
          <div key={i} style={{ height: 120, background: 'rgba(255,255,255,0.04)', borderRadius: 16, animation: 'pulse 2s infinite' }} />
        ))}
      </div>
    </div>
  );
}

function DashboardContent() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [revenueData, setRevenueData] = useState<RevenuePoint[]>([]);
  const { user } = useAuth();
  const { formatAmount } = useCurrency();

  const fetchDashboard = async () => {
    try {
      setError(null);
      const data = await apiClient.request('/api/dashboard/stats');
      setStats(data);
      try {
        const trend = await apiClient.request('/api/dashboard/revenue-trend');
        setRevenueData(Array.isArray(trend) ? trend : []);
      } catch {
        setRevenueData([]);
      }
    } catch {
      setError('Dashboard metrics could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboard();
    const interval = window.setInterval(fetchDashboard, 60000);
    return () => window.clearInterval(interval);
  }, []);

  const hasRevenueData = revenueData.some(point => Number(point.value) > 0);
  const recentOrders = stats?.recentOrders ?? [];

  if (loading) return <DashboardSkeleton />;

  if (error) {
    return (
      <div style={{
        maxWidth: 480, margin: '80px auto',
        background: '#0d1117', border: '1px solid rgba(239,68,68,0.25)',
        borderRadius: 16, padding: 32, textAlign: 'center',
      }}>
        <AlertCircle size={32} color="#ef4444" style={{ margin: '0 auto 16px' }} />
        <h3 style={{ color: '#f1f5f9', fontSize: 16, fontWeight: 600, marginBottom: 8 }}>Unable to load dashboard</h3>
        <p style={{ color: '#64748b', fontSize: 14, marginBottom: 20 }}>{error}</p>
        <button
          onClick={fetchDashboard}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 8,
            background: 'linear-gradient(135deg, #6366F1, #3B82F6)',
            color: 'white', border: 'none', borderRadius: 10,
            padding: '10px 20px', fontSize: 14, fontWeight: 600, cursor: 'pointer',
          }}
        >
          <RefreshCw size={14} /> Retry
        </button>
      </div>
    );
  }

  if (user?.role === 'SALESMAN') {
    return (
      <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 28 }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h1 style={{ fontSize: 24, fontWeight: 700, color: '#f1f5f9', marginBottom: 4 }}>
              Hello, {user.full_name?.split(' ')[0] || 'there'}
            </h1>
            <p style={{ fontSize: 14, color: '#64748b' }}>Your route, sales, and collections for today.</p>
          </div>
          <div style={{
            background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)',
            borderRadius: 10, padding: '7px 14px', fontSize: 13, color: '#94a3b8',
          }}>
            {new Date().toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' })}
          </div>
        </div>

        {/* Metrics */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
          <MetricCard title="Today's Sales" value={formatAmount(stats?.todaysSales || 0)} helper="orders created today" icon={DollarSign} tone="emerald" />
          <MetricCard title="Visits Done" value={stats?.todaysVisits || 0} helper="completed stops" icon={MapPin} tone="blue" />
          <MetricCard title="Collections" value={formatAmount(stats?.todaysCollections || 0)} helper="collected today" icon={CreditCard} tone="violet" />
          <MetricCard title="Pending Orders" value={stats?.pendingOrders || 0} helper="awaiting fulfilment" helperUp={false} icon={ShoppingCart} tone="amber" />
        </div>

        {/* Quick Actions + Recent */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr', gap: 20 }}>
          <div style={{ background: '#0d1117', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 16, padding: 24 }}>
            <h3 style={{ fontSize: 14, fontWeight: 700, color: '#e2e8f0', marginBottom: 16 }}>Quick Actions</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <QuickActionCard label="Start Visit" href="/dashboard/merchandising/visits/add" icon={MapPin} color="#6366F1" />
              <QuickActionCard label="New Order" href="/dashboard/orders/add" icon={ShoppingCart} color="#3B82F6" />
              <QuickActionCard label="Collection" href="/dashboard/collections/add" icon={CreditCard} color="#10B981" />
              <QuickActionCard label="My Stock" href="/dashboard/van-stock" icon={TruckIcon} color="#F59E0B" />
            </div>
          </div>
          <div style={{ background: '#0d1117', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 16, padding: 24 }}>
            <h3 style={{ fontSize: 14, fontWeight: 700, color: '#e2e8f0', marginBottom: 16 }}>Recent Orders</h3>
            {recentOrders.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {recentOrders.map((order: any) => (
                  <div key={order.id} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)',
                    borderRadius: 10, padding: '12px 14px',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{
                        width: 32, height: 32, borderRadius: '50%',
                        background: 'linear-gradient(135deg, #6366F1, #3B82F6)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 12, fontWeight: 700, color: 'white', flexShrink: 0,
                      }}>{order.customer_name?.charAt(0)}</div>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: '#e2e8f0' }}>{order.customer_name}</div>
                        <div style={{ fontSize: 11, color: '#475569' }}>{order.orderNumber}</div>
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: '#10B981' }}>{formatAmount(order.totalAmount)}</div>
                      <div style={{ fontSize: 11, color: '#475569' }}>
                        {new Date(order.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{
                border: '1px dashed rgba(255,255,255,0.1)', borderRadius: 12, padding: 40,
                textAlign: 'center', color: '#334155', fontSize: 13,
              }}>
                No recent orders yet.
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Admin dashboard
  return (
    <div style={{ maxWidth: 1400, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 28, fontFamily: 'Inter, system-ui, sans-serif' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 600, color: '#E9EDF1', marginBottom: 2, letterSpacing: '-0.02em' }}>Dashboard</h1>
          <p style={{ fontSize: 13, color: '#8B949E' }}>
            {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
          </p>
        </div>
      </div>

      {/* Metrics grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 16 }}>
        <MetricCard title="Total Revenue" value={formatAmount(stats?.totalRevenue || 0)} helper="delivered order revenue" icon={DollarSign} tone="emerald" />
        <MetricCard title="Active Orders" value={stats?.activeOrders ?? stats?.totalOrders ?? 0} helper={`${stats?.pendingOrders ?? 0} pending orders`} icon={ShoppingCart} tone="blue" />
        <MetricCard title="Active Vans" value={`${stats?.activeVans || 0}/${stats?.totalVans || 0}`} helper={(stats?.totalVans || 0) > 0 ? 'checked in today' : 'no vans configured'} icon={Truck} tone="violet" />
        <MetricCard title="Completion Rate" value={`${(stats?.completionRate || 0).toFixed(1)}%`} helper={`${stats?.completedOrders || 0} delivered orders`} icon={Target} tone="amber" />
      </div>

      {/* Map + Ticker */}
      <div style={{ display: 'grid', gridTemplateColumns: '3fr 1fr', gap: 20 }}>
        <div style={{ background: '#0d1117', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 16, overflow: 'hidden', minHeight: 380 }}>
          <LiveMapWidget />
        </div>
        <div style={{ background: '#0d1117', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 16, overflow: 'hidden' }}>
          <RealTimeTickerWidget />
        </div>
      </div>

      {/* Revenue chart + Leaderboard */}
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 20 }}>
        <div style={{ background: '#0d1117', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 16, padding: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
            <div>
              <h3 style={{ fontSize: 15, fontWeight: 700, color: '#e2e8f0', marginBottom: 3 }}>Revenue Trends</h3>
              <p style={{ fontSize: 12, color: '#475569' }}>Daily revenue movement for the current week</p>
            </div>
            <Link
              href="/dashboard/analytics"
              style={{
                display: 'flex', alignItems: 'center', gap: 5,
                fontSize: 12, color: '#6366F1', textDecoration: 'none',
                background: 'rgba(99,102,241,0.1)', border: '1px solid rgba(99,102,241,0.2)',
                borderRadius: 8, padding: '6px 12px', fontWeight: 600, transition: 'all 0.15s',
              }}
            >
              View report <ArrowUpRight size={12} />
            </Link>
          </div>
          <div style={{ height: 280 }}>
            {!hasRevenueData ? (
              <div style={{
                height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                border: '1px dashed rgba(255,255,255,0.1)', borderRadius: 12,
                color: '#64748b', fontSize: 13,
              }}>
                No delivered revenue recorded for the last 7 days.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={revenueData} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                  <defs>
                    <linearGradient id="revenueGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#14B8A6" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#14B8A6" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                  <XAxis dataKey="name" stroke="#8B949E" fontSize={12} tickLine={false} axisLine={false} />
                  <YAxis stroke="#8B949E" fontSize={11} tickLine={false} axisLine={false} tickFormatter={v => `${(v/1000).toFixed(0)}k`} />
                  <Tooltip
                    contentStyle={{
                      background: '#171A1E', border: '1px solid #252A31',
                      borderRadius: 8, color: '#E9EDF1', fontSize: 12,
                    }}
                    formatter={(v: number) => [formatAmount(v), 'Revenue']}
                  />
                  <Area type="monotone" dataKey="value" stroke="#14B8A6" strokeWidth={2} fillOpacity={1} fill="url(#revenueGrad)" />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div style={{ background: '#0d1117', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 16, overflow: 'hidden' }}>
          <SalesLeaderboardWidget />
        </div>
      </div>

      {/* Quick links */}
      <div style={{ background: '#0d1117', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 16, padding: 24 }}>
        <h3 style={{ fontSize: 14, fontWeight: 700, color: '#e2e8f0', marginBottom: 16 }}>Quick Access</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10 }}>
          {[
            { label: 'New Order', href: '/dashboard/orders/add', icon: ShoppingCart, color: '#3B82F6' },
            { label: 'View Deliveries', href: '/dashboard/deliveries', icon: Truck, color: '#6366F1' },
            { label: 'Van Stock', href: '/dashboard/van-stock', icon: Package, color: '#10B981' },
            { label: 'Collections', href: '/dashboard/collections', icon: CreditCard, color: '#F59E0B' },
            { label: 'Journey Plans', href: '/dashboard/journey-plans', icon: MapPin, color: '#EC4899' },
            { label: 'Live Tracking', href: '/dashboard/tracking', icon: TruckIcon, color: '#8B5CF6' },
          ].map(a => <QuickActionCard key={a.label} {...a} />)}
        </div>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <ErrorBoundary>
      <DashboardContent />
    </ErrorBoundary>
  );
}
