'use client';

import { useState, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  FilePlus2,
  Plus,
  Search,
  Edit,
  Eye,
  Calendar,
  User,
  DollarSign,
  AlertCircle
} from 'lucide-react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api';
import { useCurrency } from '@/components/providers/currency-provider';
import { useRouter } from 'next/navigation'; // Added useRouter import

interface DebitNote {
  id: string;
  debit_note_number: string;
  customer_id: string;
  customer_name: string;
  amount: number;
  reason: string;
  date_issued: string;
  reference_order_id?: string;
  reference_order_number?: string;
  status: 'Issued' | 'Paid';
}

export default function DebitNotesPage() {
  const router = useRouter();
  const { formatAmount } = useCurrency();
  const [debitNotes, setDebitNotes] = useState<DebitNote[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    fetchDebitNotes();
  }, []);

  const fetchDebitNotes = async () => {
    try {
      setLoading(true);
      const data = await apiClient.getDebitNotes();
      setDebitNotes(data);
    } catch (error) {
      console.error('Error fetching debit notes:', error);
      toast.error('Failed to load debit notes');
    } finally {
      setLoading(false);
    }
  };

  const filteredDebitNotes = debitNotes.filter(note =>
    (note.debit_note_number || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (note.customer_name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (note.reason || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  const formatCurrency = (amount: number) => {
    return formatAmount(amount);
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'Paid': return 'bg-green-100 text-green-800';
      case 'Issued': return 'bg-yellow-100 text-yellow-800';
      default: return 'bg-muted/50 text-foreground';
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'Paid': return 'text-green-600';
      case 'Issued': return 'text-yellow-600';
      default: return 'text-muted-foreground';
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
          <h1 className="text-3xl font-bold text-foreground">Debit Notes</h1>
          <p className="text-muted-foreground mt-1">Manage additional charges and debit notes</p>
        </div>
        <Button className="flex items-center gap-2" onClick={() => router.push('/dashboard/debit-notes/add')}>
          <Plus className="h-4 w-4" />
          Create Debit Note
        </Button>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search debit notes..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Badge variant="secondary" className="text-sm">
          {filteredDebitNotes.length} debit notes
        </Badge>
      </div>

      <div className="space-y-4">
        {filteredDebitNotes.map((note) => (
          <Card key={note.id} className="hover:shadow-lg transition-shadow">
            <CardHeader className="pb-4">
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-lg flex items-center gap-2">
                    <FilePlus2 className={`h-5 w-5 ${getStatusIcon(note.status)}`} />
                    {note.debit_note_number}
                  </CardTitle>
                  <CardDescription className="flex items-center gap-4 mt-2">
                    <span className="flex items-center gap-1">
                      <User className="h-3 w-3" />
                      {note.customer_name}
                    </span>
                    <span className="flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      {formatDate(note.date_issued)}
                    </span>
                    {note.reference_order_number && (
                      <span className="flex items-center gap-1">
                        <AlertCircle className="h-3 w-3" />
                        Ref: {note.reference_order_number}
                      </span>
                    )}
                  </CardDescription>
                </div>
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => router.push(`/dashboard/debit-notes/${note.id}`)}>
                    <Eye className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => router.push(`/dashboard/debit-notes/edit/${note.id}`)}>
                    <Edit className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <p className="text-sm font-medium text-foreground">Status</p>
                  <Badge className={`mt-1 ${getStatusColor(note.status)}`}>
                    {note.status}
                  </Badge>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Debit Amount</p>
                  <p className="text-lg font-semibold text-orange-600 flex items-center gap-1 mt-1">
                    <DollarSign className="h-4 w-4" />
                    {formatCurrency(note.amount)}
                  </p>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Actions</p>
                  <div className="flex gap-2 mt-1">
                    {note.status === 'Issued' && (
                      <>
                        <Button variant="outline" size="sm" onClick={() => toast.success(`Payment recorded for ${note.debit_note_number}`)}>
                          Record Payment
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => toast.info(`Reminder sent for ${note.debit_note_number}`)}>
                          Send Reminder
                        </Button>
                      </>
                    )}
                    {note.status === 'Paid' && (
                      <Button variant="outline" size="sm" disabled>
                        Paid
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-4 border-t">
                <p className="text-sm font-medium text-foreground">Reason</p>
                <p className="text-sm text-muted-foreground mt-1">{note.reason}</p>
              </div>

              {note.status === 'Paid' && (
                <div className="mt-4 pt-4 border-t border-green-500/20 bg-green-500/10 -mx-6 -mb-6 px-6 py-4 rounded-b-lg">
                  <p className="text-sm text-green-800">
                    This debit note has been paid and settled.
                  </p>
                </div>
              )}

              {note.status === 'Issued' && (
                <div className="mt-4 pt-4 border-t border-yellow-500/20 bg-yellow-500/10 -mx-6 -mb-6 px-6 py-4 rounded-b-lg">
                  <p className="text-sm text-yellow-800">
                    Payment pending for this debit note.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {filteredDebitNotes.length === 0 && (
        <div className="text-center py-12">
          <FilePlus2 className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No debit notes found</h3>
          <p className="text-muted-foreground mb-4">
            {searchTerm ? 'Try adjusting your search terms.' : 'Debit notes will appear here when issued.'}
          </p>
          <Button onClick={() => router.push('/dashboard/debit-notes/add')}>
            <Plus className="h-4 w-4 mr-2" />
            Create Debit Note
          </Button>
        </div>
      )}
    </div>
  );
}