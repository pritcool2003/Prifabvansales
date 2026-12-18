'use client';

import { FeatureUnavailable } from '@/components/feature-unavailable';

// Takeover: this page showed invented route groups. There is no route-group model or API; routes and journey plans are real.
export default function RouteGroupsPage() {
  return (
    <FeatureUnavailable
      title="Route groups"
      reason="Grouping routes is not implemented. Manage routes and their customers under Routes, and salesman visit plans under Journey Plans."
      actionLabel="Go to Routes"
      actionHref="/dashboard/routes"
    />
  );
}
