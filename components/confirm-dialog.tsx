'use client';

/**
 * In-page replacement for window.confirm / window.prompt (M4.1). Browser dialogs are blocked or auto-dismissed in embedded
 * browsers, cannot be styled, and cannot validate input. Usage:
 *
 *   const { ask, dialog } = useConfirm();
 *   const r = await ask({ title: 'Reverse receipt?', fields: [{ name: 'reason', label: 'Reason', required: true, minLength: 5 }] });
 *   if (!r) return;            // cancelled
 *   r.values.reason ...
 *   return <>{dialog} ... </>;
 */
import { useCallback, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface ConfirmField { name: string; label: string; required?: boolean; minLength?: number; type?: 'text' | 'number'; placeholder?: string }
export interface ConfirmRequest { title: string; description?: string; confirmLabel?: string; destructive?: boolean; fields?: ConfirmField[] }
export interface ConfirmResult { values: Record<string, string> }

export function useConfirm() {
  const [req, setReq] = useState<ConfirmRequest | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const resolver = useRef<((r: ConfirmResult | null) => void) | null>(null);

  const ask = useCallback((request: ConfirmRequest) => new Promise<ConfirmResult | null>((resolve) => {
    resolver.current = resolve; setValues({}); setError(null); setReq(request);
  }), []);

  const finish = (result: ConfirmResult | null) => { const r = resolver.current; resolver.current = null; setReq(null); r?.(result); };

  const submit = () => {
    for (const f of req?.fields || []) {
      const v = (values[f.name] || '').trim();
      if (f.required && !v) return setError(`${f.label} is required`);
      if (f.minLength && v.length > 0 && v.length < f.minLength) return setError(`${f.label} must be at least ${f.minLength} characters`);
      if (f.minLength && f.required && v.length < f.minLength) return setError(`${f.label} must be at least ${f.minLength} characters`);
      if (f.type === 'number' && v && !Number.isFinite(Number(v))) return setError(`${f.label} must be a number`);
    }
    finish({ values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()])) });
  };

  const dialog = (
    <Dialog open={!!req} onOpenChange={(open) => { if (!open) finish(null); }}>
      <DialogContent data-testid="confirm-dialog">
        <DialogHeader>
          <DialogTitle>{req?.title}</DialogTitle>
          <DialogDescription>{req?.description || 'Please confirm.'}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {(req?.fields || []).map((f) => (
            <div key={f.name} className="space-y-1">
              <Label htmlFor={`cf-${f.name}`}>{f.label}{f.required ? ' *' : ''}</Label>
              <Input id={`cf-${f.name}`} data-testid={`confirm-${f.name}`} type={f.type === 'number' ? 'number' : 'text'} placeholder={f.placeholder} value={values[f.name] || ''}
                onChange={(e) => setValues((p) => ({ ...p, [f.name]: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} autoFocus={f === req?.fields?.[0]} />
            </div>
          ))}
          {error && <p className="text-sm text-red-600" data-testid="confirm-error">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" data-testid="confirm-cancel" onClick={() => finish(null)}>Cancel</Button>
          <Button variant={req?.destructive ? 'destructive' : 'default'} data-testid="confirm-ok" onClick={submit}>{req?.confirmLabel || 'Confirm'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { ask, dialog };
}
