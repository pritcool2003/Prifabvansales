/**
 * AI assistant on the phone (2026-12-24). Online only: each call goes to the server, which checks the licence, the AI provider
 * and the UAE PDPL settings, and logs the call. Results are drafts: the salesman checks and changes them before anything is saved.
 */
import { apiClient } from './api';

export type AiFeature = 'SHELF_RECOGNITION' | 'ORDER_FROM_TEXT' | 'ORDER_FROM_DOCUMENT' | 'CHEQUE_READING';
let statusCache: { at: number; features: Record<string, { ready: boolean }> } | null = null;

/** Which AI features can run now (cached 5 minutes; offline = none). */
export async function aiReady(feature: AiFeature): Promise<boolean> {
  try {
    if (!statusCache || Date.now() - statusCache.at > 300000) {
      const r: any = await apiClient.request('/ai/status', { retries: 0 } as any);
      statusCache = { at: Date.now(), features: r?.features || {} };
    }
    return Boolean(statusCache.features[feature]?.ready);
  } catch { return false; }
}

function photoForm(field: string, uri: string, name: string) {
  const form = new FormData();
  form.append(field, { uri, name, type: 'image/jpeg' } as any);
  return form;
}

export interface AiOrderLine { asWritten: string | null; quantity: number; unit: string | null; productId: string | null; productName: string | null; matchConfidence: number }
export const orderFromText = (text: string): Promise<{ aiCallId: string; lines: AiOrderLine[]; unmatched: number }> =>
  apiClient.request('/ai/order-from-text', { method: 'POST', body: JSON.stringify({ text }), retries: 0 } as any);

export const readCheque = (uri: string): Promise<{ aiCallId: string; bankName: string | null; chequeNumber: string | null; chequeDate: string | null; amount: number | null; warnings: string[] }> =>
  apiClient.request('/ai/read-cheque', { method: 'POST', body: photoForm('file', uri, 'cheque.jpg') as any, retries: 0 } as any);

export const analyzeShelf = (uri: string): Promise<{ aiCallId: string; analysisId: string; products: Array<{ productId: string | null; productName: string | null; asSeen: string | null; facings: number }>; competitorFacings: number | null }> =>
  apiClient.request('/ai/analyze-shelf', { method: 'POST', body: photoForm('photo', uri, 'shelf.jpg') as any, retries: 0 } as any);

export const decideAi = (aiCallId: string, accepted: boolean) =>
  apiClient.request(`/ai/calls/${aiCallId}/decision`, { method: 'POST', body: JSON.stringify({ accepted }), retries: 0 } as any).catch(() => undefined);
export const confirmShelf = (analysisId: string, products?: Array<{ productId: string; facings: number }>, competitorFacings?: number | null) =>
  apiClient.request(`/ai/shelf-analyses/${analysisId}/confirm`, { method: 'POST', body: JSON.stringify({ products, competitorFacings }), retries: 0 } as any).catch(() => undefined);
