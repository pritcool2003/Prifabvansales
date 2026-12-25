'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';
import { JourneyPlanForm, PlanValues } from '@/components/journey-plan-form';

// Takeover: previously a form over three hard-coded demo customers that reported success without saving.
export default function AddJourneyPlanPage() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const initial = useMemo<PlanValues>(() => ({ name: '', salesmanId: '', startDate: new Date().toISOString().split('T')[0], endDate: '', stops: [] }), []);

  const save = async (v: PlanValues) => {
    if (saving) return;
    setSaving(true);
    try {
      await apiClient.createJourneyPlan({
        name: v.name, salesmanId: v.salesmanId, startDate: v.startDate, ...(v.endDate ? { endDate: v.endDate } : {}),
        customerStops: v.stops.map((s) => ({ customerId: s.customerId, dayOfWeek: s.dayOfWeek })),
      });
      toast.success('Journey plan created');
      router.push('/dashboard/journey-plans');
    } catch (error: any) {
      toast.error(describeApiError(error, 'Failed to create the journey plan'));
    } finally { setSaving(false); }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.back()}><ArrowLeft className="h-4 w-4 mr-2" />Back</Button>
        <div>
          <h1 className="text-3xl font-bold text-foreground">New Journey Plan</h1>
          <p className="text-muted-foreground mt-1">Assign customers and visit days to a salesman</p>
        </div>
      </div>
      <JourneyPlanForm initial={initial} saving={saving} submitLabel="Create Plan" onSubmit={save} />
    </div>
  );
}
