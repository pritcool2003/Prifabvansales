'use client';

import { useParams } from 'next/navigation';
import { FeatureUnavailable } from '@/components/feature-unavailable';

// Takeover: this page loaded a hard-coded demo route and reported "updated" without saving. The API has no route-update
// endpoint; customers are assigned to a route from the route plan.
export default function EditRoutePage() {
  const id = useParams().id as string;
  return (
    <FeatureUnavailable
      title="Edit route"
      reason="Changing a route's name or details is not supported yet. To change which customers are on this route, open the route plan."
      actionLabel="Open route plan"
      actionHref={`/dashboard/routes/${id}`}
    />
  );
}
