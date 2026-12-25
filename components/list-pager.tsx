'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** "51–100 of 50,000" with previous / next. */
export function ListPager({ page, pageSize, total, onPage, noun = 'rows' }: { page: number; pageSize: number; total: number; onPage: (p: number) => void; noun?: string }) {
  const last = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  return (
    <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground" data-testid="list-pager">
      <span className="tabular-nums">{from.toLocaleString('en')}–{Math.min(page * pageSize, total).toLocaleString('en')} of {total.toLocaleString('en')} {noun}</span>
      {last > 1 && (
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4 rtl:rotate-180" /></Button>
          <span className="tabular-nums">{page} / {last.toLocaleString('en')}</span>
          <Button type="button" variant="outline" size="sm" disabled={page >= last} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4 rtl:rotate-180" /></Button>
        </div>
      )}
    </div>
  );
}
