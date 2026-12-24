'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  FileText, Download, Calendar, TrendingUp, Users, Package,
  DollarSign, TruckIcon, MapPin, CreditCard, FileBarChart
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';

type ReportSummary = {
  reportsGenerated: number;
  scheduledReports: number;
  dataExportedBytes: number;
  lastGenerated: {
    reportName: string;
    relativeTime: string;
  } | null;
};

const defaultReportSummary: ReportSummary = {
  reportsGenerated: 0,
  scheduledReports: 0,
  dataExportedBytes: 0,
  lastGenerated: null
};

const formatBytes = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, index);
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
};

export default function ReportsPage() {
  const [generating, setGenerating] = useState<string | null>(null);
  const [reportSummary, setReportSummary] = useState<ReportSummary>(defaultReportSummary);

  const reportEndpoints: Record<string, string> = {
    'daily-sales': '/api/reports/daily-sales',
    'van-stock': '/api/reports/van-stock',
    'stock-variance': '/api/reports/stock-variance',
    'return-report': '/api/reports/returns-damage-expiry',
    'collection-report': '/api/reports/cash-collections',
    'customer-aging': '/api/reports/outstanding-aging',
    'tax-report': '/api/reports/vat',
    'visit-report': '/api/reports/visit-productivity',
    'settlement-variance': '/api/reports/settlement-variance',
  };

  const generateReport = async (reportId: string, reportName: string) => {
    const endpoint = reportEndpoints[reportId];
    if (!endpoint) {
      toast.info(`${reportName} is not wired to an operational export yet`);
      return;
    }

    setGenerating(reportName);
    try {
      const data = await apiClient.request(endpoint);
      const rowCount = Array.isArray(data) ? data.length : data?.rows?.length || data?.data?.length || 0;
      toast.success(`${reportName} generated with ${rowCount} row(s)`);
      fetchReportSummary();
    } catch (error: any) {
      toast.error(error?.message || `Failed to generate ${reportName}`);
    } finally {
      setGenerating(null);
    }
  };

  const exportCsv = async (reportId: string, reportName: string) => {
    const endpoint = reportEndpoints[reportId];
    if (!endpoint) {
      toast.info(`${reportName} CSV export is not available yet`);
      return;
    }

    try {
      const csv = await apiClient.request(`${endpoint}?format=csv`);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${reportId}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
      fetchReportSummary();
    } catch (error: any) {
      toast.error(error?.message || `Failed to export ${reportName}`);
    }
  };

  const fetchReportSummary = async () => {
    try {
      const summary = await apiClient.request('/api/reports/summary');
      setReportSummary({
        reportsGenerated: Number(summary?.reportsGenerated || 0),
        scheduledReports: Number(summary?.scheduledReports || 0),
        dataExportedBytes: Number(summary?.dataExportedBytes || 0),
        lastGenerated: summary?.lastGenerated || null
      });
    } catch (error) {
      console.error('Failed to load report summary:', error);
      setReportSummary(defaultReportSummary);
    }
  };

  useEffect(() => {
    fetchReportSummary();
  }, []);

  const reportCategories = [
    {
      title: 'Sales Reports',
      icon: TrendingUp,
      color: 'blue',
      reports: [
        { id: 'daily-sales', name: 'Daily Sales Summary', description: 'Sales breakdown by day' },
        { id: 'monthly-sales', name: 'Monthly Sales Report', description: 'Comprehensive monthly sales analysis' },
        { id: 'salesman-performance', name: 'Salesman Performance', description: 'Individual salesman metrics' },
        { id: 'product-sales', name: 'Product-wise Sales', description: 'Sales by product category' },
        { id: 'customer-sales', name: 'Customer-wise Sales', description: 'Sales by customer' },
      ]
    },
    {
      title: 'Inventory Reports',
      icon: Package,
      color: 'purple',
      reports: [
        { id: 'stock-summary', name: 'Stock Summary', description: 'Current stock levels' },
        { id: 'van-stock', name: 'Van Stock Report', description: 'Stock in all vans' },
        { id: 'stock-variance', name: 'Stock Variance Report', description: 'Variance from reconciliation' },
        { id: 'low-stock', name: 'Low Stock Alert', description: 'Products below minimum level' },
        { id: 'expiry-report', name: 'Expiry Report', description: 'Products nearing expiry' },
      ]
    },
    {
      title: 'Financial Reports',
      icon: DollarSign,
      color: 'emerald',
      reports: [
        { id: 'revenue-report', name: 'Revenue Report', description: 'Total revenue breakdown' },
        { id: 'outstanding', name: 'Outstanding Receivables', description: 'Pending customer payments' },
        { id: 'collection-report', name: 'Collection Report', description: 'Daily collections summary' },
        { id: 'settlement-variance', name: 'Settlement Variance', description: 'Cash, card, cheque and stock variance' },
        { id: 'expense-report', name: 'Expense Report', description: 'Operational expenses' },
        { id: 'profit-loss', name: 'Profit & Loss', description: 'P&L statement' },
      ]
    },
    {
      title: 'Operations Reports',
      icon: TruckIcon,
      color: 'amber',
      reports: [
        { id: 'delivery-report', name: 'Delivery Report', description: 'Delivery status and metrics' },
        { id: 'route-efficiency', name: 'Route Efficiency', description: 'Route performance analysis' },
        { id: 'visit-report', name: 'Visit Report', description: 'Merchandising visits summary' },
        { id: 'return-report', name: 'Returns Report', description: 'Product returns analysis' },
        { id: 'van-utilization', name: 'Van Utilization', description: 'Van usage statistics' },
      ]
    },
    {
      title: 'Customer Reports',
      icon: Users,
      color: 'rose',
      reports: [
        { id: 'customer-list', name: 'Customer Master List', description: 'All active customers' },
        { id: 'new-customers', name: 'New Customers', description: 'Recently added customers' },
        { id: 'customer-aging', name: 'Customer Aging', description: 'Outstanding by age' },
        { id: 'inactive-customers', name: 'Inactive Customers', description: 'Customers with no recent orders' },
        { id: 'top-customers', name: 'Top Customers', description: 'Highest revenue customers' },
      ]
    },
    {
      title: 'Compliance Reports',
      icon: FileBarChart,
      color: 'indigo',
      reports: [
        { id: 'tax-report', name: 'Tax Report', description: 'VAT/Tax summary' },
        { id: 'audit-trail', name: 'Audit Trail', description: 'System activity log' },
        { id: 'invoice-register', name: 'Invoice Register', description: 'All invoices issued' },
        { id: 'credit-note-register', name: 'Credit Note Register', description: 'All credit notes' },
        { id: 'regulatory-compliance', name: 'Regulatory Compliance', description: 'Compliance checklist' },
      ]
    },
  ];

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-zinc-950 p-4 sm:p-6 space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Reports & Analytics</h1>
          <p className="text-zinc-400 mt-1">Generate comprehensive business reports</p>
        </div>
        <Button variant="outline" className="gap-2 self-start sm:self-auto">
          <Calendar className="h-4 w-4" />
          Schedule Reports
        </Button>
      </div>

      <Tabs defaultValue={reportCategories[0].title} className="min-w-0 space-y-6">
        <div className="w-full max-w-full overflow-x-auto rounded-md border border-zinc-800 bg-zinc-900 [scrollbar-width:thin]">
          <TabsList className="flex h-auto w-max min-w-full justify-start gap-1 border-0 bg-transparent p-1">
            {reportCategories.map((category) => (
              <TabsTrigger key={category.title} value={category.title} className="h-10 shrink-0 gap-2 px-3">
                <category.icon className="h-4 w-4" />
                {category.title}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        {reportCategories.map((category) => (
          <TabsContent key={category.title} value={category.title} className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {category.reports.map((report) => (
                <Card key={report.id} className="bg-zinc-900/50 border-zinc-800 hover:border-zinc-700 transition-colors">
                  <CardHeader>
                    <CardTitle className="text-lg text-foreground flex items-center gap-2">
                      <FileText className={`h-5 w-5 text-${category.color}-400`} />
                      {report.name}
                    </CardTitle>
                    <CardDescription className="text-zinc-400">
                      {report.description}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex gap-2">
                    <Button
                      onClick={() => generateReport(report.id, report.name)}
                      disabled={generating === report.name}
                      className="flex-1"
                      size="sm"
                    >
                      {generating === report.name ? (
                        <>
                          <div className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" />
                          Generating...
                        </>
                      ) : (
                        <>
                          <FileText className="h-4 w-4 mr-2" />
                          Generate
                        </>
                      )}
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => exportCsv(report.id, report.name)}>
                      <Download className="h-4 w-4" />
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>
        ))}
      </Tabs>

      {/* Quick Stats */}
      <div className="grid gap-4 md:grid-cols-4">
        <Card className="bg-zinc-900/50 border-zinc-800">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-zinc-400">Reports Generated</CardTitle>
            <FileText className="h-4 w-4 text-blue-400" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-foreground">{reportSummary.reportsGenerated.toLocaleString()}</div>
            <p className="text-xs text-zinc-500 mt-1">This month</p>
          </CardContent>
        </Card>
        <Card className="bg-zinc-900/50 border-zinc-800">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-zinc-400">Scheduled Reports</CardTitle>
            <Calendar className="h-4 w-4 text-purple-400" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-foreground">{reportSummary.scheduledReports.toLocaleString()}</div>
            <p className="text-xs text-zinc-500 mt-1">Active schedules</p>
          </CardContent>
        </Card>
        <Card className="bg-zinc-900/50 border-zinc-800">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-zinc-400">Data Exported</CardTitle>
            <Download className="h-4 w-4 text-emerald-400" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-foreground">{formatBytes(reportSummary.dataExportedBytes)}</div>
            <p className="text-xs text-zinc-500 mt-1">Total exports</p>
          </CardContent>
        </Card>
        <Card className="bg-zinc-900/50 border-zinc-800">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-zinc-400">Last Generated</CardTitle>
            <FileBarChart className="h-4 w-4 text-amber-400" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-foreground">{reportSummary.lastGenerated?.relativeTime || 'Never'}</div>
            <p className="text-xs text-zinc-500 mt-1">{reportSummary.lastGenerated?.reportName || 'No reports yet'}</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
