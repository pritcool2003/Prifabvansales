'use client';

import { useRef, useState } from 'react';

/**
 * Double-submit protection for forms that create something (M4.1).
 *  - a ref (not state) blocks re-entry, so two or three clicks in the same tick send exactly one request;
 *  - one stable client request id is used for the whole submission attempt and sent as X-Client-Request-Id, so even a
 *    retry after an ambiguous failure (timeout) is deduplicated by the server's idempotency (GRN, collections, unload...);
 *  - the id is dropped after success or after a definite rejection (4xx), so the next submission is a new one.
 */
export function useSubmitGuard() {
  const inFlight = useRef(false);
  const requestId = useRef<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

  const run = async <T,>(fn: (headers: Record<string, string>) => Promise<T>): Promise<T | undefined> => {
    if (inFlight.current) return undefined;
    inFlight.current = true;
    setSubmitting(true);
    if (!requestId.current) requestId.current = newId();
    try {
      const result = await fn({ 'X-Client-Request-Id': requestId.current });
      requestId.current = null;
      return result;
    } catch (error: any) {
      if (typeof error?.status === 'number' && error.status >= 400 && error.status < 500) requestId.current = null;
      throw error;
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  return { run, submitting };
}
