'use client';

import { useEffect, useMemo, useState, type ElementType } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  AlertCircle,
  AlertTriangle,
  Building,
  Calendar,
  CheckCircle,
  Clock,
  DollarSign,
  Download,
  FileText,
  Plus,
  Search,
  Shield,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ||
  (process.env.NODE_ENV === 'production'
    ? 'https://your-production-api.com'
    : 'http://localhost:3001');

type ComplianceStatus = 'Compliant' | 'Due Soon' | 'Overdue' | 'Pending';
type VatStatus = 'Filed' | 'Pending' | 'Overdue';

interface ComplianceDocument {
  id: string;
  name: string;
  mime_type: string;
  size: number;
  uploaded_at: string;
}

interface ComplianceItem {
  id: string;
  type: string;
  title: string;
  description: string;
  due_date: string;
  status: ComplianceStatus;
  authority: string;
  reference_number?: string;
  amount?: number | null;
  completed_at?: string | null;
  last_updated: string;
  documents: ComplianceDocument[];
}

interface VATReturn {
  id: string;
  period_key: string;
  period: string;
  period_start: string;
  period_end: string;
  due_date: string;
  status: VatStatus;
  sales_amount: number;
  vat_amount: number;
  adjustment_amount: number;
  net_vat_amount: number;
  filed_date?: string | null;
  filing_reference?: string | null;
}

const blankItem = {
  type: 'Trade License',
  title: '',
  authority: '',
  due_date: '',
  description: '',
  reference_number: '',
  amount: '',
};

async function downloadEndpoint(endpoint: string, filename: string) {
  const response = await fetch(`${API_BASE_URL}${endpoint}`, { credentials: 'include' });
  if (!response.ok) {
    const errorData = await response.json().catch(() => null);
    throw new Error(errorData?.error || `Download failed (${response.status})`);
  }
  const blob = await response.blob();
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

export default function CompliancePage() {
  const [complianceItems, setComplianceItems] = useState<ComplianceItem[]>([]);
  const [vatReturns, setVatReturns] = useState<VATReturn[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [newItem, setNewItem] = useState(blankItem);
  const [saving, setSaving] = useState(false);
  const [filingReferences, setFilingReferences] = useState<Record<string, string>>({});

  const loadCompliance = async () => {
    try {
      setError(null);
      const [items, returns] = await Promise.all([
        apiClient.request('/api/compliance/items'),
        apiClient.request('/api/compliance/vat-returns'),
      ]);
      setComplianceItems(Array.isArray(items) ? items : []);
      setVatReturns(Array.isArray(returns) ? returns : []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Compliance data could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCompliance();
  }, []);

  const filteredItems = useMemo(() => {
    const term = searchTerm.toLowerCase();
    return complianceItems.filter(item =>
      item.title.toLowerCase().includes(term) ||
      item.authority.toLowerCase().includes(term) ||
      item.type.toLowerCase().includes(term)
    );
  }, [complianceItems, searchTerm]);

  const licenseItems = complianceItems.filter(item => item.type !== 'VAT');

  const createItem = async () => {
    if (!newItem.title || !newItem.authority || !newItem.due_date) {
      toast.error('Title, authority, and due date are required.');
      return;
    }

    try {
      setSaving(true);
      await apiClient.request('/api/compliance/items', {
        method: 'POST',
        body: JSON.stringify({
          ...newItem,
          amount: newItem.amount ? Number(newItem.amount) : null,
        }),
      });
      setNewItem(blankItem);
      setShowCreate(false);
      toast.success('Compliance item created.');
      await loadCompliance();
    } catch (createError) {
      toast.error(createError instanceof Error ? createError.message : 'Could not create compliance item.');
    } finally {
      setSaving(false);
    }
  };

  const markComplete = async (item: ComplianceItem) => {
    try {
      await apiClient.request(`/api/compliance/items/${item.id}/complete`, { method: 'POST' });
      toast.success(`${item.title} marked compliant.`);
      await loadCompliance();
    } catch (completeError) {
      toast.error(completeError instanceof Error ? completeError.message : 'Could not update item.');
    }
  };

  const deleteItem = async (item: ComplianceItem) => {
    try {
      await apiClient.request(`/api/compliance/items/${item.id}`, { method: 'DELETE' });
      toast.success(`${item.title} archived.`);
      await loadCompliance();
    } catch (deleteError) {
      toast.error(deleteError instanceof Error ? deleteError.message : 'Could not archive item.');
    }
  };

  const uploadDocument = async (item: ComplianceItem, file: File | null) => {
    if (!file) return;
    const formData = new FormData();
    formData.append('document', file);
    try {
      await apiClient.request(`/api/compliance/items/${item.id}/documents`, {
        method: 'POST',
        body: formData,
      });
      toast.success('Document uploaded.');
      await loadCompliance();
    } catch (uploadError) {
      toast.error(uploadError instanceof Error ? uploadError.message : 'Could not upload document.');
    }
  };

  const fileVatReturn = async (vatReturn: VATReturn) => {
    const filingReference = filingReferences[vatReturn.period_key] || vatReturn.filing_reference || `LOCAL-${vatReturn.period_key}`;

    try {
      await apiClient.request(`/api/compliance/vat-returns/${vatReturn.period_key}/file`, {
        method: 'POST',
        body: JSON.stringify({ filing_reference: filingReference }),
      });
      toast.success(`${vatReturn.period} marked as filed.`);
      setFilingReferences((current) => ({ ...current, [vatReturn.period_key]: '' }));
      await loadCompliance();
    } catch (fileError) {
      toast.error(fileError instanceof Error ? fileError.message : 'Could not file VAT return.');
    }
  };

  const formatCurrency = (amount: number | null | undefined) => {
    if (amount === null || amount === undefined) return 'N/A';
    return new Intl.NumberFormat('en-AE', {
      style: 'currency',
      currency: 'AED'
    }).format(amount);
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-AE', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'Compliant':
      case 'Filed':
        return 'bg-green-100 text-green-800';
      case 'Due Soon':
      case 'Pending':
        return 'bg-yellow-100 text-yellow-800';
      case 'Overdue':
        return 'bg-red-100 text-red-800';
      default:
        return 'bg-muted/50 text-foreground';
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'Compliant':
      case 'Filed':
        return CheckCircle;
      case 'Due Soon':
      case 'Pending':
        return Clock;
      case 'Overdue':
        return AlertTriangle;
      default:
        return Clock;
    }
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case 'VAT':
        return DollarSign;
      case 'Trade License':
      case 'Municipality':
        return Building;
      case 'Labor':
        return Users;
      case 'Health':
      case 'Fire Safety':
        return Shield;
      default:
        return FileText;
    }
  };

  const getDaysUntilDue = (dueDateString: string) => {
    const dueDate = new Date(dueDateString);
    const today = new Date();
    dueDate.setHours(0, 0, 0, 0);
    today.setHours(0, 0, 0, 0);
    return Math.ceil((dueDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  };

  if (loading) {
    return (
      <div className="p-6 space-y-4">
        {[...Array(5)].map((_, i) => (
          <Card key={i}>
            <CardHeader>
              <div className="h-4 bg-muted rounded animate-pulse mb-2" />
              <div className="h-3 bg-muted rounded animate-pulse" />
            </CardHeader>
          </Card>
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6">
        <Card className="max-w-xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertCircle className="h-5 w-5 text-red-500" />
              Unable to load compliance
            </CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={loadCompliance}>Retry</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Compliance Management</h1>
          <p className="text-muted-foreground mt-1">Track regulatory compliance, VAT returns, documents, and renewals</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="gap-2" onClick={() => setShowCreate(value => !value)}>
            <Plus className="h-4 w-4" />
            Add Item
          </Button>
          <Button className="gap-2" onClick={() => downloadEndpoint('/api/compliance/report', 'compliance-report.csv').catch(error => toast.error(error.message))}>
            <FileText className="h-4 w-4" />
            Generate Report
          </Button>
        </div>
      </div>

      {showCreate && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">New Compliance Item</CardTitle>
            <CardDescription>Add a license, permit, certificate, or renewal obligation.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-3">
            <Input placeholder="Type" value={newItem.type} onChange={(event) => setNewItem({ ...newItem, type: event.target.value })} />
            <Input placeholder="Title" value={newItem.title} onChange={(event) => setNewItem({ ...newItem, title: event.target.value })} />
            <Input placeholder="Authority" value={newItem.authority} onChange={(event) => setNewItem({ ...newItem, authority: event.target.value })} />
            <Input
              placeholder="Due date (YYYY-MM-DD)"
              value={newItem.due_date}
              onChange={(event) => setNewItem({ ...newItem, due_date: event.target.value })}
            />
            <Input placeholder="Reference number" value={newItem.reference_number} onChange={(event) => setNewItem({ ...newItem, reference_number: event.target.value })} />
            <Input type="number" min="0" step="0.01" placeholder="Amount" value={newItem.amount} onChange={(event) => setNewItem({ ...newItem, amount: event.target.value })} />
            <Input className="md:col-span-2" placeholder="Description" value={newItem.description} onChange={(event) => setNewItem({ ...newItem, description: event.target.value })} />
            <Button disabled={saving} onClick={createItem}>{saving ? 'Saving...' : 'Save Item'}</Button>
          </CardContent>
        </Card>
      )}

      <Tabs defaultValue="overview" className="space-y-6">
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="vat">VAT Returns</TabsTrigger>
          <TabsTrigger value="licenses">Licenses & Permits</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          <div className="grid gap-4 md:grid-cols-4">
            <SummaryCard title="Total Items" value={complianceItems.length} helper="Compliance items tracked" />
            <SummaryCard title="Compliant" value={complianceItems.filter(item => item.status === 'Compliant').length} helper="Up to date" tone="text-green-600" />
            <SummaryCard title="Due Soon" value={complianceItems.filter(item => item.status === 'Due Soon').length} helper="Requires attention" tone="text-yellow-600" />
            <SummaryCard title="Overdue" value={complianceItems.filter(item => item.status === 'Overdue').length} helper="Immediate action needed" tone="text-red-600" />
          </div>

          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <div className="relative max-w-md flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search compliance items..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-10"
              />
            </div>
            <Badge variant="secondary" className="w-fit text-sm">
              {filteredItems.length} items
            </Badge>
          </div>

          <div className="space-y-4">
            {filteredItems.length === 0 ? (
              <EmptyState message={searchTerm ? 'No compliance items match your search.' : 'No compliance items have been created yet.'} />
            ) : (
              filteredItems.map((item) => (
                <ComplianceItemCard
                  key={item.id}
                  item={item}
                  getStatusColor={getStatusColor}
                  getStatusIcon={getStatusIcon}
                  getTypeIcon={getTypeIcon}
                  getDaysUntilDue={getDaysUntilDue}
                  formatCurrency={formatCurrency}
                  formatDate={formatDate}
                  onComplete={markComplete}
                  onDelete={deleteItem}
                  onUpload={uploadDocument}
                />
              ))
            )}
          </div>
        </TabsContent>

        <TabsContent value="vat" className="space-y-6">
          <div className="space-y-4">
            <h2 className="text-xl font-semibold">VAT Returns</h2>
            {vatReturns.length === 0 ? (
              <EmptyState message="No VAT return periods are available." />
            ) : (
              vatReturns.map((vatReturn) => {
                const StatusIcon = getStatusIcon(vatReturn.status);
                return (
                  <Card key={vatReturn.period_key} className="hover:shadow-lg transition-shadow">
                    <CardHeader className="pb-4">
                      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                        <div>
                          <CardTitle className="text-lg flex items-center gap-2">
                            <DollarSign className="h-5 w-5 text-green-600" />
                            VAT Return - {vatReturn.period}
                          </CardTitle>
                          <CardDescription className="mt-2 flex flex-wrap items-center gap-4">
                            <span className="flex items-center gap-1">
                              <Calendar className="h-3 w-3" />
                              Due: {formatDate(vatReturn.due_date)}
                            </span>
                            {vatReturn.filed_date && (
                              <span className="flex items-center gap-1">
                                <CheckCircle className="h-3 w-3" />
                                Filed: {formatDate(vatReturn.filed_date)}
                              </span>
                            )}
                            {vatReturn.filing_reference && <span>Ref: {vatReturn.filing_reference}</span>}
                          </CardDescription>
                        </div>
                        <Badge className={`flex w-fit items-center gap-1 ${getStatusColor(vatReturn.status)}`}>
                          <StatusIcon className="h-3 w-3" />
                          {vatReturn.status}
                        </Badge>
                      </div>
                    </CardHeader>
                    <CardContent>
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
                        <AmountBlock label="Sales Amount" value={formatCurrency(vatReturn.sales_amount)} />
                        <AmountBlock label="Output VAT" value={formatCurrency(vatReturn.vat_amount)} />
                        <AmountBlock label="Adjustments" value={formatCurrency(vatReturn.adjustment_amount)} />
                        <AmountBlock label="Net VAT" value={formatCurrency(vatReturn.net_vat_amount)} />
                      </div>
                      <div className="mt-4 flex flex-wrap gap-2">
                        {vatReturn.status !== 'Filed' && (
                          <>
                            <Input
                              className="h-9 max-w-xs"
                              placeholder={`Filing ref, e.g. LOCAL-${vatReturn.period_key}`}
                              value={filingReferences[vatReturn.period_key] ?? ''}
                              onChange={(event) => setFilingReferences((current) => ({
                                ...current,
                                [vatReturn.period_key]: event.target.value
                              }))}
                            />
                            <Button variant="outline" size="sm" onClick={() => fileVatReturn(vatReturn)}>
                              File Return
                            </Button>
                          </>
                        )}
                        <Button variant="outline" size="sm" onClick={() => downloadEndpoint(`/api/compliance/vat-returns/${vatReturn.period_key}/download`, `vat-return-${vatReturn.period_key}.csv`).catch(error => toast.error(error.message))}>
                          <Download className="h-4 w-4 mr-1" />
                          Download
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })
            )}
          </div>
        </TabsContent>

        <TabsContent value="licenses" className="space-y-6">
          <div className="space-y-4">
            <h2 className="text-xl font-semibold">Licenses & Permits</h2>
            {licenseItems.length === 0 ? (
              <EmptyState message="No license or permit items have been created yet." />
            ) : (
              licenseItems.map((item) => (
                <ComplianceItemCard
                  key={item.id}
                  item={item}
                  compact
                  getStatusColor={getStatusColor}
                  getStatusIcon={getStatusIcon}
                  getTypeIcon={getTypeIcon}
                  getDaysUntilDue={getDaysUntilDue}
                  formatCurrency={formatCurrency}
                  formatDate={formatDate}
                  onComplete={markComplete}
                  onDelete={deleteItem}
                  onUpload={uploadDocument}
                />
              ))
            )}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function SummaryCard({ title, value, helper, tone = '' }: { title: string; value: number; helper: string; tone?: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className={`text-2xl font-bold ${tone}`}>{value}</div>
        <p className="text-xs text-muted-foreground">{helper}</p>
      </CardContent>
    </Card>
  );
}

function AmountBlock({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-sm font-medium text-foreground">{label}</p>
      <p className="text-lg font-semibold text-blue-600 mt-1">{value}</p>
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <Card>
      <CardContent className="py-10 text-center text-sm text-muted-foreground">
        {message}
      </CardContent>
    </Card>
  );
}

function ComplianceItemCard({
  item,
  compact,
  getStatusColor,
  getStatusIcon,
  getTypeIcon,
  getDaysUntilDue,
  formatCurrency,
  formatDate,
  onComplete,
  onDelete,
  onUpload,
}: {
  item: ComplianceItem;
  compact?: boolean;
  getStatusColor: (status: string) => string;
  getStatusIcon: (status: string) => ElementType;
  getTypeIcon: (type: string) => ElementType;
  getDaysUntilDue: (dueDate: string) => number;
  formatCurrency: (amount: number | null | undefined) => string;
  formatDate: (date: string) => string;
  onComplete: (item: ComplianceItem) => void;
  onDelete: (item: ComplianceItem) => void;
  onUpload: (item: ComplianceItem, file: File | null) => void;
}) {
  const StatusIcon = getStatusIcon(item.status);
  const TypeIcon = getTypeIcon(item.type);
  const daysUntilDue = getDaysUntilDue(item.due_date);
  const fileInputId = `compliance-doc-${item.id}`;

  return (
    <Card className="hover:shadow-lg transition-shadow">
      <CardHeader className="pb-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div>
            <CardTitle className="text-lg flex items-center gap-2">
              <TypeIcon className="h-5 w-5 text-blue-600" />
              {item.title}
            </CardTitle>
            <CardDescription className="mt-2 flex flex-wrap items-center gap-4">
              <span className="flex items-center gap-1">
                <Building className="h-3 w-3" />
                {item.authority}
              </span>
              <span className="flex items-center gap-1">
                <Calendar className="h-3 w-3" />
                Due: {formatDate(item.due_date)}
              </span>
              {item.reference_number && <span>Ref: {item.reference_number}</span>}
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            {item.status !== 'Compliant' && (
              <Button variant="outline" size="sm" onClick={() => onComplete(item)}>
                <CheckCircle className="h-4 w-4 mr-1" />
                Complete
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => document.getElementById(fileInputId)?.click()}>
              <Upload className="h-4 w-4 mr-1" />
              Upload
            </Button>
            <input
              id={fileInputId}
              type="file"
              className="hidden"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              onChange={(event) => {
                onUpload(item, event.target.files?.[0] || null);
                event.target.value = '';
              }}
            />
            <Button variant="ghost" size="sm" onClick={() => onDelete(item)}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className={`grid grid-cols-1 gap-4 ${compact ? 'md:grid-cols-3' : 'md:grid-cols-4'}`}>
          <div>
            <p className="text-sm font-medium text-foreground">Status</p>
            <Badge className={`mt-1 flex items-center gap-1 w-fit ${getStatusColor(item.status)}`}>
              <StatusIcon className="h-3 w-3" />
              {item.status}
            </Badge>
          </div>
          <div>
            <p className="text-sm font-medium text-foreground">Type</p>
            <Badge variant="outline" className="mt-1">{item.type}</Badge>
          </div>
          {!compact && (
            <div>
              <p className="text-sm font-medium text-foreground">Days Until Due</p>
              <p className={`text-lg font-semibold mt-1 ${daysUntilDue < 0 ? 'text-red-600' : daysUntilDue <= 30 ? 'text-yellow-600' : 'text-green-600'}`}>
                {daysUntilDue < 0 ? `${Math.abs(daysUntilDue)} overdue` : `${daysUntilDue} days`}
              </p>
            </div>
          )}
          <div>
            <p className="text-sm font-medium text-foreground">Amount</p>
            <p className="text-lg font-semibold text-blue-600 mt-1">{formatCurrency(item.amount)}</p>
          </div>
        </div>

        {item.description && (
          <div className="mt-4 pt-4 border-t">
            <p className="text-sm text-muted-foreground">{item.description}</p>
          </div>
        )}

        <div className="mt-4 pt-4 border-t">
          <p className="text-sm font-medium text-foreground mb-2">Documents</p>
          {item.documents.length === 0 ? (
            <p className="text-sm text-muted-foreground">No documents uploaded.</p>
          ) : (
            <div className="flex gap-2 flex-wrap">
              {item.documents.map((doc) => (
                <Button
                  key={doc.id}
                  variant="outline"
                  size="sm"
                  className="gap-1"
                  onClick={() => downloadEndpoint(`/api/compliance/items/${item.id}/documents/${doc.id}/download`, doc.name).catch(error => toast.error(error.message))}
                >
                  <FileText className="h-3 w-3" />
                  {doc.name}
                </Button>
              ))}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
