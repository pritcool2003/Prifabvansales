'use client';

import { ExpenseDialog } from './ExpenseDialog';
import { useState, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Receipt,
  Plus,
  Search,
  Edit,
  Eye,
  Calendar,
  User,
  DollarSign,
  Car,
  Fuel,
  Wrench,
  Coffee,
  Phone,
  FileText
} from 'lucide-react';
import { toast } from '@/lib/toast';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api';

interface Expense {
  id: string;
  expense_number: string;
  salesman_id: string;
  salesman_name: string;
  category: 'Fuel' | 'Maintenance' | 'Meals' | 'Communication' | 'Parking' | 'Tolls' | 'Other';
  amount: number;
  date: string;
  description: string;
  receipt_url?: string;
  status: 'Pending' | 'Approved' | 'Rejected' | 'Reimbursed';
  approved_by?: string;
  approval_date?: string;
  notes?: string;
}

export default function ExpensesPage() {
  const router = useRouter();
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    fetchExpenses();
  }, []);

  const fetchExpenses = async () => {
    try {
      setLoading(true);
      const data = await apiClient.getExpenses();
      setExpenses(data);
    } catch (error) {
      console.error('Error fetching expenses:', error);
      toast.error('Failed to load expenses');
    } finally {
      setLoading(false);
    }
  };

  const handleApprove = async (id: string) => {
    try {
      await apiClient.approveExpense(id);
      toast.success('Expense approved!');
      fetchExpenses();
    } catch (error) {
      toast.error('Failed to approve expense');
    }
  };

  const handleReject = async (id: string) => {
    try {
      await apiClient.rejectExpense(id);
      toast.success('Expense rejected');
      fetchExpenses();
    } catch (error) {
      toast.error('Failed to reject expense');
    }
  };

  const handleReimburse = async (id: string) => {
    try {
      await apiClient.reimburseExpense(id);
      toast.success('Expense marked as reimbursed!');
      fetchExpenses();
    } catch (error) {
      toast.error('Failed to mark as reimbursed');
    }
  };

  const filteredExpenses = expenses.filter(expense =>
    expense.expense_number.toLowerCase().includes(searchTerm.toLowerCase()) ||
    expense.salesman_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (expense.description || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  const formatCurrency = (amount: number) => {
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
      case 'Approved': return 'bg-green-100 text-green-800';
      case 'Reimbursed': return 'bg-blue-100 text-blue-800';
      case 'Pending': return 'bg-yellow-100 text-yellow-800';
      case 'Rejected': return 'bg-red-100 text-red-800';
      default: return 'bg-muted/50 text-foreground';
    }
  };

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case 'Fuel': return Fuel;
      case 'Maintenance': return Wrench;
      case 'Meals': return Coffee;
      case 'Communication': return Phone;
      case 'Parking': return Car;
      case 'Tolls': return Car;
      default: return Receipt;
    }
  };

  const getCategoryColor = (category: string) => {
    switch (category) {
      case 'Fuel': return 'bg-orange-100 text-orange-800';
      case 'Maintenance': return 'bg-red-100 text-red-800';
      case 'Meals': return 'bg-green-100 text-green-800';
      case 'Communication': return 'bg-blue-100 text-blue-800';
      case 'Parking': return 'bg-purple-100 text-purple-800';
      case 'Tolls': return 'bg-indigo-100 text-indigo-800';
      default: return 'bg-muted/50 text-foreground';
    }
  };

  if (loading) {
    return (
      <div className="p-6">
        <div className="space-y-4">
          {[...Array(5)].map((_, i) => (
            <Card key={i}>
              <CardHeader>
                <div className="h-4 bg-muted rounded animate-pulse mb-2"></div>
                <div className="h-3 bg-muted rounded animate-pulse"></div>
              </CardHeader>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Expenses</h1>
          <p className="text-muted-foreground mt-1">Track and manage business expenses</p>
        </div>
        <Button className="flex items-center gap-2" onClick={() => setAdding(true)}>
          <Plus className="h-4 w-4" />
          Add Expense
        </Button>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search expenses..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Badge variant="secondary" className="text-sm">
          {filteredExpenses.length} expenses
        </Badge>
      </div>

      <div className="space-y-4">
        {filteredExpenses.map((expense) => {
          const CategoryIcon = getCategoryIcon(expense.category);

          return (
            <Card key={expense.id} className="hover:shadow-lg transition-shadow">
              <CardHeader className="pb-4">
                <div className="flex items-start justify-between">
                  <div>
                    <CardTitle className="text-lg flex items-center gap-2">
                      <CategoryIcon className="h-5 w-5 text-blue-600" />
                      {expense.expense_number}
                    </CardTitle>
                    <CardDescription className="flex items-center gap-4 mt-2">
                      <span className="flex items-center gap-1">
                        <User className="h-3 w-3" />
                        {expense.salesman_name}
                      </span>
                      <span className="flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {formatDate(expense.date)}
                      </span>
                    </CardDescription>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="ghost" size="sm" onClick={() => toast.info(`Viewing ${expense.expense_number}...`)}>
                      <Eye className="h-4 w-4" />
                    </Button>
                    {expense.status === 'Pending' && (
                      <Button variant="ghost" size="sm" onClick={() => toast.info(`Editing ${expense.expense_number}...`)}>
                        <Edit className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div>
                    <p className="text-sm font-medium text-foreground">Category</p>
                    <Badge className={`mt-1 ${getCategoryColor(expense.category)}`}>
                      {expense.category}
                    </Badge>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">Amount</p>
                    <p className="text-lg font-semibold text-green-600 flex items-center gap-1 mt-1">
                      <DollarSign className="h-4 w-4" />
                      {formatCurrency(expense.amount)}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">Status</p>
                    <Badge className={`mt-1 ${getStatusColor(expense.status)}`}>
                      {expense.status}
                    </Badge>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">Actions</p>
                    <div className="flex gap-2 mt-1">
                      {expense.status === 'Pending' && (
                        <>
                          <Button variant="outline" size="sm" className="text-green-600" onClick={() => toast.success(`${expense.expense_number} approved!`)}>
                            Approve
                          </Button>
                          <Button variant="outline" size="sm" className="text-red-600" onClick={() => toast.error(`${expense.expense_number} rejected`)}>
                            Reject
                          </Button>
                        </>
                      )}
                      {expense.status === 'Approved' && (
                        <Button variant="outline" size="sm" onClick={() => toast.success(`${expense.expense_number} reimbursed!`)}>
                          Reimburse
                        </Button>
                      )}
                      {expense.receipt_url && (
                        <Button variant="outline" size="sm" onClick={() => toast.info('Opening receipt...')}>
                          <FileText className="h-4 w-4 mr-1" />
                          Receipt
                        </Button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-4 border-t">
                  <p className="text-sm font-medium text-foreground">Description</p>
                  <p className="text-sm text-muted-foreground mt-1">{expense.description}</p>
                </div>

                {expense.notes && (
                  <div className="mt-2">
                    <p className="text-sm font-medium text-foreground">Notes</p>
                    <p className="text-sm text-muted-foreground mt-1">{expense.notes}</p>
                  </div>
                )}

                {expense.approved_by && (
                  <div className="mt-4 pt-4 border-t">
                    <p className="text-sm text-muted-foreground">
                      Approved by {expense.approved_by} on {expense.approval_date ? formatDate(expense.approval_date) : 'N/A'}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {filteredExpenses.length === 0 && (
        <div className="text-center py-12">
          <Receipt className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No expenses found</h3>
          <p className="text-muted-foreground mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Expense records will appear here when added.'}
          </p>
          <Button onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4 mr-2" />
            Add Expense
          </Button>
        </div>
      )}
      <ExpenseDialog open={adding} onClose={() => setAdding(false)} onSaved={fetchExpenses} />
    </div>
  );
}