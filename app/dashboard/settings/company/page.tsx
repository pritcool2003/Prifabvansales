'use client';

import { DocumentNumbers } from './DocumentNumbers';
import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import { Building2, Languages, Save } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

export default function CompanySettingsPage() {
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState<any>({
    company_name: '',
    company_name_ar: '',
    company_trn: '',
    company_address: '',
    company_address_ar: '',
    bilingual_prints: false
  });

  useEffect(() => {
    fetchSettings();
  }, []);

  const fetchSettings = async () => {
    try {
      const data = await apiClient.getCompanySettings();
      if (data) setForm(data);
    } catch (error) {
      toast.error('Failed to load company settings');
    }
  };

  const handleSave = async () => {
    setLoading(true);
    try {
      const data = await apiClient.updateCompanySettings(form);
      setForm(data || {});
      toast.success('Settings saved successfully');
    } catch (error: any) {
      toast.error(error?.message || 'Failed to save settings');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6 space-y-6 max-w-4xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Company Settings</h1>
          <p className="text-muted-foreground mt-1">Manage your organization details and invoicing preferences</p>
        </div>
        <Button onClick={handleSave} disabled={loading}>
          <Save className="h-4 w-4 mr-2" />
          {loading ? 'Saving...' : 'Save Changes'}
        </Button>
      </div>

      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-blue-600" />
              Organization Details
            </CardTitle>
            <CardDescription>
              Basic information about your company for invoices and reports
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Company Name (English)</Label>
                <Input
                  value={form.company_name || ''}
                  onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                  placeholder="e.g. Acme Trading LLC"
                />
              </div>
              <div className="space-y-2">
                <Label>Company Name (Arabic)</Label>
                <Input
                  value={form.company_name_ar || ''}
                  onChange={(e) => setForm({ ...form, company_name_ar: e.target.value })}
                  placeholder="e.g. شركة اكيمي للتجارة"
                  className="text-right"
                  dir="rtl"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>Tax Registration Number (TRN)</Label>
              <Input
                value={form.company_trn || ''}
                onChange={(e) => setForm({ ...form, company_trn: e.target.value })}
                placeholder="100xxxxx"
              />
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="company_emirate">Emirate (e-invoicing)</Label>
                <select id="company_emirate" className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={form.company_emirate || 'Dubai'} onChange={(e) => setForm({ ...form, company_emirate: e.target.value })}>
                  {['Dubai', 'Abu Dhabi', 'Sharjah', 'Ajman', 'Umm Al Quwain', 'Ras Al Khaimah', 'Fujairah'].map((em) => <option key={em} value={em}>{em}</option>)}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="company_city">City</Label>
                <Input id="company_city" value={form.company_city || ''} onChange={(e) => setForm({ ...form, company_city: e.target.value })} placeholder="e.g. Dubai" />
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Address (English)</Label>
                <Input
                  value={form.company_address || ''}
                  onChange={(e) => setForm({ ...form, company_address: e.target.value })}
                  placeholder="e.g. P.O. Box 1234, Dubai, UAE"
                />
              </div>
              <div className="space-y-2">
                <Label>Address (Arabic)</Label>
                <Input
                  value={form.company_address_ar || ''}
                  onChange={(e) => setForm({ ...form, company_address_ar: e.target.value })}
                  placeholder="الموقع"
                  className="text-right"
                  dir="rtl"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Languages className="h-5 w-5 text-purple-600" />
              Localization & Preferences
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between p-4 border rounded-lg bg-muted/30">
              <div className="space-y-0.5">
                <Label className="text-base font-medium">Bilingual Invoices</Label>
                <p className="text-sm text-muted-foreground">
                  Enable English and Arabic text on generated PDF invoices and receipts
                </p>
              </div>
              <Switch
                checked={!!form.bilingual_prints}
                onCheckedChange={(checked) => setForm({ ...form, bilingual_prints: checked })}
              />
            </div>
          </CardContent>
        </Card>
        <DocumentNumbers />
      </div>
    </div>
  );
}
