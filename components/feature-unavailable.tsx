'use client';

/**
 * Honest placeholder for screens whose back-end does not exist yet (takeover: these screens used to show hard-coded demo
 * data or report success for actions that were never saved). Says what is missing and where the real workflow is.
 */
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Info } from 'lucide-react';

export function FeatureUnavailable({ title, reason, actionLabel, actionHref }: { title: string; reason: string; actionLabel?: string; actionHref?: string }) {
  const router = useRouter();
  return (
    <div className="p-6 space-y-6">
      <Button variant="ghost" onClick={() => router.back()}><ArrowLeft className="h-4 w-4 mr-2" />Back</Button>
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Info className="h-5 w-5 text-muted-foreground" />{title}</CardTitle>
          <CardDescription>Not available in this version</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">{reason}</p>
          {actionHref && actionLabel && <Button onClick={() => router.push(actionHref)}>{actionLabel}</Button>}
        </CardContent>
      </Card>
    </div>
  );
}
