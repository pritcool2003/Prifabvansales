'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { apiClient } from '@/lib/api';
import { describeApiError } from '@/lib/workflow-permissions';
import { JourneyPlanForm, PlanValues } from '@/components/journey-plan-form';

// Takeover: previously loaded a hard-coded demo plan and never saved. Now loads GET /api/journey-plans/:id and saves with PUT.
export default function EditJourneyPlanPage() {
  const router = useRouter();
  const planId = useParams().id as string;
  const [initial, setInitial] = useState<PlanValues | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiClient.getJourneyPlan(planId).then((p: any) => {
      if (cancelled) return;
      const plan = p?.data || p;
      setInitial({
        name: plan.plan_name || plan.name || '',
        salesmanId: plan.salesman_id || plan.salesmanId || '',
        startDate: plan.start_date || '',
        endDate: plan.end_date || '',
        stops: (plan.customer_stops || []).slice().sort((a: any, b: any) => (a.visit_order || 0) - (b.visit_order || 0))
          .map((s: any) => ({ customerId: s.customer_id, customerName: s.customer_name || s.customer_id, dayOfWeek: s.day_of_week || 'MONDAY' })),
      });
    }).catch((e: any) => { if (!cancelled) setLoadError(describeApiError(e, 'Failed to load the journey plan')); });
    return () => { cancelled = true; };
  }, [planId]);

  const save = async (v: PlanValues) => {
    if (saving) return;
    setSaving(true);
    try {
      await apiClient.updateJourneyPlan(planId, {
        name: v.name, startDate: v.startDate, endDate: v.endDate || null,
        customerStops: v.stops.map((s) => ({ customerId: s.customerId, dayOfWeek: s.dayOfWeek })),
      });
      toast.success('Journey plan saved');
      router.push('/dashboard/journey-plans');
    } catch (error: any) {
      toast.error(describeApiError(error, 'Failed to save the journey plan'));
    } finally { setSaving(false); }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.back()}><ArrowLeft className="h-4 w-4 mr-2" />Back</Button>
        <div>
          <h1 className="text-3xl font-bold text-foreground">Edit Journey Plan</h1>
          <p className="text-muted-foreground mt-1">Changes apply to the salesman&apos;s app at the next sync</p>
        </div>
      </div>
      {loadError ? (
        <Card><CardContent className="pt-6 text-destructive">{loadError}</CardContent></Card>
      ) : !initial ? (
        <div className="flex justify-center p-10"><Loader2 className="h-8 w-8 animate-spin" /></div>
      ) : (
        <JourneyPlanForm initial={initial} salesmanLocked saving={saving} submitLabel="Save Plan" onSubmit={save} />
      )}
    </div>
  );
}
