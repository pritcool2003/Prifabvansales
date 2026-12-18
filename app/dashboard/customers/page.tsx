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
import { useCurrency } from '@/components/providers/currency-provider';
import { toast } from 'sonner';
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
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState(() => searchParams.get('search') || '');

  useEffect(() => {
    fetchCustomers();
  }, []);

  useEffect(() => {
    setSearchTerm(searchParams.get('search') || '');
  }, [searchParams]);

  const fetchCustomers = async () => {
    try {
      const data = await apiClient.getCustomers();
      setCustomers(data);
    } catch (error) {
      console.error('Error fetching customers:', error);
    } finally {
      setLoading(false);
    }
  };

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
        toast.error('Failed to delete customer');
      }
    }
  };

  const filteredCustomers = useMemo(() => {
    const normalizedSearch = searchTerm.toLowerCase();

    return customers.filter(customer =>
      customer.name.toLowerCase().includes(normalizedSearch) ||
      (customer.contact_person || '').toLowerCase().includes(normalizedSearch) ||
      (customer.phone || '').includes(searchTerm) ||
      (customer.email || '').toLowerCase().includes(normalizedSearch)
    );
  }, [customers, searchTerm]);

  const formatCurrency = (amount?: number) => {
    if (!amount) return 'Not set';
    return formatAmount(amount);
  };

  const handleExportCustomers = () => {
    try {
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
          customer.credit_limit || 0, // Using existing credit_limit
          customer.creditDays || 30,
          customer.payment_terms || '', // Using existing payment_terms
          customer.gstin || '', // Using existing gstin for TRN
          customer.latitude || '',
          customer.longitude || '',
          customer.status || 'Active'
        ].map(field => {
          // Escape fields containing commas or quotes
          const stringField = String(field);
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

      toast.success(`Exported ${filteredCustomers.length} customers successfully`);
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
          {filteredCustomers.length} customers
        </Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filteredCustomers.map((customer) => (
          <Card key={customer.id} className="hover:shadow-lg transition-shadow">
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-lg">{customer.name}</CardTitle>
                  <CardDescription className="flex items-center gap-1 mt-1">
                    <User className="h-3 w-3" />
                    {customer.contact_person}
                  </CardDescription>
                </div>
                <div className="flex gap-1">
                  <Button variant="ghost" size="sm" onClick={() => handleView(customer.id)}>
                    <Eye className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => handleEdit(customer.id)}>
                    <Edit className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-red-600 hover:text-red-700"
                    onClick={() => handleDelete(customer.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Phone className="h-4 w-4" />
                {customer.phone}
              </div>
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Mail className="h-4 w-4" />
                {customer.email}
              </div>
              <div className="flex items-start gap-2 text-sm text-muted-foreground">
                <MapPin className="h-4 w-4 mt-0.5" />
                <div>
                  {customer.address_line_1}
                  {customer.address_line_2 && <br />}
                  {customer.address_line_2}
                  <br />
                  {customer.city}, {customer.state} {customer.pincode}
                </div>
              </div>
              <div className="flex items-center justify-between pt-2 border-t">
                <div className="flex items-center gap-2 text-sm">
                  <CreditCard className="h-4 w-4" />
                  {customer.payment_terms}
                </div>
                <Badge variant="outline">
                  {formatCurrency(customer.credit_limit)}
                </Badge>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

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
