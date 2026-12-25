'use client';

import { useState, useEffect, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Users,
  Plus,
  Search,
  Edit,
  Trash2,
  Phone,
  Mail,
  MapPin,
  CreditCard,
  User,
  Eye,
  MoreVertical,
  Upload,
  Download,
  FileDown
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { ListPager } from '@/components/list-pager';
import { useServerList } from '@/hooks/use-server-list';
import { useCurrency } from '@/components/providers/currency-provider';
import { toast } from '@/lib/toast';
import { useConfirm } from '@/components/confirm-dialog';

interface Customer {
  id: string;
  customerCode?: string;
  firstName?: string;
  lastName?: string;
  name: string;
  email?: string;
  phone?: string;
  profileImageUrl?: string;
  officeAddress?: string;
  homeAddress?: string;
  address?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  region?: string;
  emirate?: string;
  latitude?: number;
  longitude?: number;
  erpCode?: string;
  customerGroup?: string;
  customerCategory?: string;
  customerType?: string;
  grandChannel?: string;
  parentChannel?: string;
  salesOrganization?: string;
  lobCompany?: string;
  trn?: string;
  trnName?: string;
  vatTreatment?: string;
  withVat?: boolean;
  rebate?: number;
  creditLimit?: number;
  currentBalance?: number;
  creditDays?: number;
  shipToParty?: string;
  soldToParty?: string;
  payer?: string;
  billToParty?: string;
  status?: string;
  isBlocked?: boolean;
  expiryDate?: string;
  createdAt?: string;
  updatedAt?: string;
  // Legacy fields for backward compatibility
  contact_person?: string;
  address_line_1?: string;
  address_line_2?: string;
  pincode?: string;
  gstin?: string;
  payment_terms?: string;
  credit_limit?: number;
  assigned_salesman_id?: string;
  salesman_name?: string;
  created_at?: string;
}

export default function CustomersPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { formatAmount } = useCurrency();
  const list = useServerList<Customer>('/api/customers', { pageSize: 48, initialSearch: searchParams.get('search') || '' });
  const { rows: customers, setRows: setCustomers, search: searchTerm, setSearch: setSearchTerm, reload: fetchCustomers } = list;
  const loading = list.loading && !customers.length;
  const urlSearch = searchParams.get('search') || '';
  useEffect(() => { setSearchTerm(urlSearch); }, [urlSearch, setSearchTerm]);

  const handleEdit = (customerId: string) => {
    router.push(`/dashboard/customers/edit/${customerId}`);
  };

  const handleView = (customerId: string) => {
    router.push(`/dashboard/customers/view/${customerId}`);
  };

  const { ask, dialog } = useConfirm();

  const handleDelete = async (customerId: string) => {
    if (await ask({ title: 'Delete?', description: 'Are you sure you want to delete this customer?', confirmLabel: 'Delete', destructive: true })) {
      try {
        await apiClient.deleteCustomer(customerId);
        setCustomers(prev => prev.filter(customer => customer.id !== customerId));
        toast.success('Customer deleted successfully');
      } catch (error) {
        console.error('Error deleting customer:', error);
        toast.error((error as any)?.message || 'Failed to delete customer');
      }
    }
  };

  const filteredCustomers = customers;

  const formatCurrency = (amount?: number) => {
    if (!amount) return 'Not set';
    return formatAmount(amount);
  };

  /** Export everything that matches the search, not only the page on screen. */
  const handleExportCustomers = async () => {
    try {
      const filteredCustomers: Customer[] = [];
      for (let page = 1; page <= 250; page++) {
        const r = await apiClient.requestPage<Customer>(`/api/customers?${new URLSearchParams({ page: String(page), limit: '200', ...(searchTerm.trim() ? { search: searchTerm.trim() } : {}) })}`);
        filteredCustomers.push(...r.rows);
        if (filteredCustomers.length >= r.total || !r.rows.length) break;
      }
      // Convert customers to CSV with comprehensive headers matching reference app
      const headers = [
        'Customer',
        'First Name',
        'Last Name',
        'Email',
        'Mobile',
        'Country',
        'Region',
        'State',
        'City',
        'Grand Customer',
        'Route',
        'Channel',
        'Customer Type',
        'Address Line 1',
        'Address Line 2',
        'City',
        'State',
        'Zipcode',
        'Price',
        'LOB',
        'Credit Limit',
        'Credit Days',
        'Payment Terms',
        'TRN to be paid to 3rd Party',
        'Latitude',
        'Longitude',
        'Status'
      ];

      const csvContent = [
        headers.join(','),
        ...filteredCustomers.map(customer => [
          customer.customerCode || '',
          customer.firstName || '',
          customer.lastName || '',
          customer.email || '',
          customer.phone || '',
          customer.country || 'UAE',
          customer.region || '',
          customer.state || '',
          customer.city || '',
          customer.grandChannel || '',
          '', // Route - to be implemented
          customer.parentChannel || '',
          customer.customerType || 'Centralized',
          customer.officeAddress || '',
          customer.homeAddress || '',
          customer.city || '',
          customer.state || '',
          customer.postalCode || '',
          '', // Price - to be implemented
          customer.lobCompany || '',
          Number(customer.creditLimit) || 0,
          customer.creditDays ?? 30,
          `Net ${customer.creditDays ?? 30}`,
          customer.trn || '',
          customer.latitude || '',
          customer.longitude || '',
          customer.status || 'Active'
        ].map(field => {
          // Escape fields containing commas or quotes; a leading = + - @ would run as a formula in Excel
          const raw = String(field);
          const stringField = typeof field === 'string' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
          if (stringField.includes(',') || stringField.includes('"') || stringField.includes('\n')) {
            return `"${stringField.replace(/"/g, '""')}"`;
          }
          return stringField;
        }).join(','))
      ].join('\n');

      // Create blob and download
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      link.setAttribute('href', url);
      link.setAttribute('download', `customers_export_${new Date().toISOString().split('T')[0]}.csv`);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      toast.success(`Exported ${list.total.toLocaleString('en')} customers successfully`);
    } catch (error) {
      console.error('Export error:', error);
      toast.error('Failed to export customers');
    }
  };

  const handleDownloadTemplate = () => {
    try {
      // Create CSV template with headers
      const headers = ['Customer Code*', 'First Name', 'Last Name', 'Company Name*', 'Email*', 'Phone', 'Office Address*', 'City', 'State', 'Postal Code', 'Country', 'ERP Code', 'Customer Type', 'Credit Limit', 'TRN'];
      const sampleRow = ['CUST-0001', 'John', 'Doe', 'ABC Trading LLC', 'john@example.com', '+971501234567', 'Sheikh Zayed Road', 'Dubai', 'Dubai', '12345', 'UAE', 'ERP001', 'Centralized', '50000', '123456789012345'];

      const csvContent = [headers.join(','), sampleRow.join(',')].join('\n');

      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      link.setAttribute('href', url);
      link.setAttribute('download', 'customer_import_template.csv');
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      toast.success('Template downloaded successfully');
    } catch (error) {
      console.error('Download template error:', error);
      toast.error('Failed to download template');
    }
  };

  const handleImportCustomers = () => {
    // Create file input
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,.xlsx';
    input.onchange = async (e: any) => {
      const file = e.target.files[0];
      if (!file) return;

      try {
        const text = await file.text();
        const lines = text.split('\n');

        if (lines.length < 2) {
          toast.error('File is empty or invalid');
          return;
        }

        // Parse CSV (simple implementation)
        const headers = lines[0].split(',').map((h: string) => h.trim());
        const customers = [];

        for (let i = 1; i < lines.length; i++) {
          if (!lines[i].trim()) continue;

          const values = lines[i].split(',').map((v: string) => v.trim());
          const customer: any = {};

          headers.forEach((header: string, index: number) => {
            const key = header.toLowerCase().replace(/\*/g, '').replace(/ /g, '');
            customer[key] = values[index] || '';
          });

          customers.push(customer);
        }

        // Import customers one by one
        let successCount = 0;
        let errorCount = 0;

        for (const customer of customers) {
          try {
            await apiClient.createCustomer({
              customerCode: customer.customercode,
              firstName: customer.firstname,
              lastName: customer.lastname,
              name: customer.companyname,
              email: customer.email,
              phone: customer.phone,
              officeAddress: customer.officeaddress,
              city: customer.city,
              state: customer.state,
              postalCode: customer.postalcode,
              country: customer.country || 'UAE',
              erpCode: customer.erpcode,
              customerType: customer.customertype || 'Centralized',
              creditLimit: parseFloat(customer.creditlimit) || 0,
              trn: customer.trn,
            });
            successCount++;
          } catch (error) {
            console.error('Import error for customer:', customer, error);
            errorCount++;
          }
        }

        if (successCount > 0) {
          toast.success(`Successfully imported ${successCount} customers`);
          fetchCustomers(); // Refresh the list
        }
        if (errorCount > 0) {
          toast.warning(`Failed to import ${errorCount} customers`);
        }
      } catch (error) {
        console.error('Import error:', error);
        toast.error('Failed to import customers');
      }
    };
    input.click();
  };

  if (loading) {
    return (
      <div className="p-6">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[...Array(6)].map((_, i) => (
            <Card key={i}>
              <CardHeader>
                <div className="h-4 bg-muted rounded animate-pulse mb-2"></div>
                <div className="h-3 bg-muted rounded animate-pulse"></div>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  <div className="h-3 bg-muted rounded animate-pulse"></div>
                  <div className="h-3 bg-muted rounded animate-pulse"></div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      {dialog}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Customers</h1>
          <p className="text-muted-foreground mt-1">Manage your customer database</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            className="flex items-center gap-2"
            onClick={() => router.push('/dashboard/customers/add')}
          >
            <Plus className="h-4 w-4" />
            Add Customer
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon">
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={handleImportCustomers}>
                <Upload className="mr-2 h-4 w-4" />
                Import Customer
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleExportCustomers}>
                <Download className="mr-2 h-4 w-4" />
                Export Customer
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleDownloadTemplate}>
                <FileDown className="mr-2 h-4 w-4" />
                Download Template
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search customers..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Badge variant="secondary" className="text-sm">
          {list.total.toLocaleString('en')} customers
        </Badge>
      </div>

      {list.error && <p role="alert" className="text-sm text-red-600">{list.error}</p>}
      {filteredCustomers.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-sm" aria-busy={list.loading}>
              <thead><tr className="border-b border-border bg-muted/40 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <th className="px-3 py-3">Customer</th><th className="px-3 py-3">Phone</th><th className="hidden px-3 py-3 lg:table-cell">City</th><th className="hidden px-3 py-3 lg:table-cell">Terms</th><th className="px-3 py-3 text-right">Credit limit</th><th className="px-3 py-3 text-right">Actions</th>
              </tr></thead>
              <tbody className={`divide-y divide-border ${list.loading ? 'opacity-60' : ''}`}>
                {filteredCustomers.map((customer) => (
                  <tr key={customer.id} className="cursor-pointer transition-colors hover:bg-muted/30" onClick={() => handleView(customer.id)}>
                    <td className="px-3 py-3"><div className="max-w-[300px] truncate font-medium text-foreground">{customer.name}</div><div className="text-xs text-muted-foreground">{customer.customerCode}</div></td>
                    <td className="whitespace-nowrap px-3 py-3 tabular-nums text-muted-foreground">{customer.phone || '—'}</td>
                    <td className="hidden px-3 py-3 text-muted-foreground lg:table-cell">{customer.city || customer.emirate || '—'}</td>
                    <td className="hidden whitespace-nowrap px-3 py-3 text-muted-foreground lg:table-cell">{customer.creditDays ? `${customer.creditDays} days` : 'Cash'}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{customer.isBlocked && <Badge variant="outline" className="mr-2 border-red-500/30 bg-red-500/15 text-red-300">Blocked</Badge>}{formatCurrency(Number(customer.creditLimit))}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <Button variant="ghost" size="icon" className="h-8 w-8" title="View" aria-label={`View ${customer.name}`} onClick={() => handleView(customer.id)}><Eye className="h-4 w-4" /></Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8" title="Edit" aria-label={`Edit ${customer.name}`} onClick={() => handleEdit(customer.id)}><Edit className="h-4 w-4" /></Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-red-600" title="Delete" aria-label={`Delete ${customer.name}`} onClick={() => handleDelete(customer.id)}><Trash2 className="h-4 w-4" /></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <ListPager page={list.page} pageSize={list.pageSize} total={list.total} onPage={list.setPage} noun="customers" />

      {filteredCustomers.length === 0 && (
        <div className="text-center py-12">
          <Users className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No customers found</h3>
          <p className="text-muted-foreground mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Get started by adding your first customer.'}
          </p>
          <Button onClick={() => router.push('/dashboard/customers/add')}>
            <Plus className="h-4 w-4 mr-2" />
            Add Customer
          </Button>
        </div>
      )}
    </div>
  );
}
