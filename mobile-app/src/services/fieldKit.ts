/**
 * Field kit (competitor coverage, 2026-12-24): surveys/audits and customer asset checks on the phone, offline-first.
 *
 *  - Reference data (applicable surveys, assets placed at my customers) comes from GET /mobile/field-kit and is cached in
 *    AsyncStorage, so forms open without a connection.
 *  - Answers, asset checks and service requests go into the normal sync queue (Sync Center shows them, they are tied to the
 *    signed-in account, retried with the same clientRequestId). The server validates everything again.
 *  - Photos are copied into the app's document folder and listed in `pendingPhotos`; the sync engine uploads them right
 *    before the item is pushed and puts the server file path in the payload (syncEngine.resolvePendingPhotos).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from './api';
import { syncEngine } from './syncEngine';
import { createClientRequestId } from './clientRequestId';

export type QuestionKind = 'TEXT' | 'NUMBER' | 'YES_NO' | 'SINGLE_CHOICE' | 'MULTI_CHOICE' | 'RATING' | 'PHOTO';
export interface SurveyQuestion { id: string; position: number; kind: QuestionKind; prompt: string; options?: string[] | null; required: boolean; minValue?: string | number | null; maxValue?: string | number | null }
export interface Survey { id: string; title: string; description?: string | null; customerGroup?: string | null; questions: SurveyQuestion[] }
export interface FieldAsset { id: string; assetCode: string; type: string; name: string; serialNumber?: string | null; brand?: string | null; customerId: string }
export interface FieldKit { generatedAt: string; surveys: Survey[]; assets: FieldAsset[]; customerGroups?: Record<string, string | null> }
export interface PendingPhoto { target: string; uri: string }

const KEY = 'vansales.fieldKit:v1';

export async function cachedFieldKit(): Promise<FieldKit | null> {
  try { const raw = await AsyncStorage.getItem(KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
}

/** Fetches a fresh kit when online; falls back to the cached one. `fromCache` tells the screen which it got. */
export async function loadFieldKit(): Promise<{ kit: FieldKit | null; fromCache: boolean }> {
  try {
    const kit: FieldKit = await apiClient.request('/mobile/field-kit');
    await AsyncStorage.setItem(KEY, JSON.stringify(kit));
    return { kit, fromCache: false };
  } catch {
    return { kit: await cachedFieldKit(), fromCache: true };
  }
}

export function surveysForCustomer(kit: FieldKit | null, customerId: string): Survey[] {
  if (!kit) return [];
  const group = kit.customerGroups?.[customerId] ?? null;
  return kit.surveys.filter((s) => !s.customerGroup || s.customerGroup === group);
}

export function assetsForCustomer(kit: FieldKit | null, customerId: string): FieldAsset[] {
  return (kit?.assets || []).filter((a) => a.customerId === customerId);
}

/** Same rules as the server (fieldExecutionService.validateAnswers); returns a message per invalid question id. */
export function validateSurveyAnswers(survey: Survey, answers: Record<string, any>, photos: Record<string, string>): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const q of survey.questions) {
    const v = q.kind === 'PHOTO' ? photos[q.id] : answers[q.id];
    const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
    if (empty) { if (q.required) errors[q.id] = 'Required'; continue; }
    if (q.kind === 'NUMBER') {
      const n = Number(v);
      const min = q.minValue === null || q.minValue === undefined ? null : Number(q.minValue);
      const max = q.maxValue === null || q.maxValue === undefined ? null : Number(q.maxValue);
      if (!Number.isFinite(n)) errors[q.id] = 'Enter a number';
      else if (min !== null && n < min) errors[q.id] = `At least ${min}`;
      else if (max !== null && n > max) errors[q.id] = `At most ${max}`;
    }
    if (q.kind === 'TEXT' && String(v).length > 2000) errors[q.id] = 'Too long';
  }
  return errors;
}

/** Copies a captured photo into the app's document folder so it survives until it is uploaded. */
export async function keepPhoto(uri: string): Promise<string> {
  try {
    const FS = require('expo-file-system/legacy');
    if (!FS?.documentDirectory) return uri;
    const dir = `${FS.documentDirectory}field-photos/`;
    await FS.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
    const target = `${dir}${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    await FS.copyAsync({ from: uri, to: target });
    return target;
  } catch {
    return uri;
  }
}

function coords(location?: { latitude?: number; longitude?: number } | null) {
  return location && Number.isFinite(location.latitude) && Number.isFinite(location.longitude) ? { latitude: location.latitude, longitude: location.longitude } : {};
}

export async function queueSurveyResponse(args: { survey: Survey; customerId: string; answers: Record<string, any>; photos: Record<string, string>; location?: any }) {
  const clientRequestId = createClientRequestId('survey_responses');
  const answers: Record<string, any> = {};
  for (const q of args.survey.questions) {
    const v = args.answers[q.id];
    if (q.kind === 'PHOTO' || v === undefined || v === null || v === '') continue;
    answers[q.id] = q.kind === 'NUMBER' || q.kind === 'RATING' ? Number(v) : v;
  }
  const pendingPhotos: PendingPhoto[] = Object.entries(args.photos).filter(([, uri]) => !!uri).map(([qid, uri]) => ({ target: `answers.${qid}`, uri }));
  await syncEngine.queueSync('survey_responses', clientRequestId, 'create', {
    surveyId: args.survey.id, surveyTitle: args.survey.title, customerId: args.customerId, answers, capturedAt: new Date().toISOString(), ...coords(args.location), pendingPhotos,
  }, clientRequestId);
  return clientRequestId;
}

export async function queueAssetVerification(args: { asset: FieldAsset; customerId: string; present: boolean; condition: string; purityPercent?: number | null; notes?: string; photoUri?: string | null; location?: any }) {
  const clientRequestId = createClientRequestId('asset_verifications');
  await syncEngine.queueSync('asset_verifications', clientRequestId, 'create', {
    assetId: args.asset.id, assetCode: args.asset.assetCode, customerId: args.customerId, present: args.present, condition: args.condition,
    purityPercent: args.purityPercent ?? null, notes: args.notes || undefined, verifiedAt: new Date().toISOString(), ...coords(args.location),
    pendingPhotos: args.photoUri ? [{ target: 'photoUrl', uri: args.photoUri }] : [],
  }, clientRequestId);
  return clientRequestId;
}

export async function queueServiceRequest(args: { asset: FieldAsset; issue: string; priority: 'LOW' | 'NORMAL' | 'HIGH' }) {
  const clientRequestId = createClientRequestId('asset_service_requests');
  await syncEngine.queueSync('asset_service_requests', clientRequestId, 'create', {
    assetId: args.asset.id, assetCode: args.asset.assetCode, issue: args.issue, priority: args.priority,
  }, clientRequestId);
  return clientRequestId;
}

/* ---- competitor coverage: shelf audit, customer contacts, delivery signature (all queued, offline-first) ---- */

export interface ShelfLine { productId: string; name: string; facingCount: number; stockCount: number; price?: number; nearExpiryQty?: number | null; expiryDate?: string | null }

export async function queueShelfAudit(args: { customerId: string; competitorFacings: number | null; lines: ShelfLine[]; notes?: string }) {
  const clientRequestId = createClientRequestId('shelf_audits');
  await syncEngine.queueSync('shelf_audits', clientRequestId, 'create', {
    customerId: args.customerId, competitorFacings: args.competitorFacings, notes: args.notes, capturedAt: new Date().toISOString(),
    products: args.lines.map((l) => ({ productId: l.productId, facingCount: l.facingCount, stockCount: l.stockCount, price: l.price ?? 0, nearExpiryQty: l.nearExpiryQty ?? null, expiryDate: l.expiryDate || null })),
  }, clientRequestId);
  return clientRequestId;
}

export function shareOfShelf(lines: ShelfLine[], competitorFacings: number | null): number | null {
  const own = lines.reduce((s, l) => s + (Number(l.facingCount) || 0), 0);
  if (competitorFacings === null || own + competitorFacings <= 0) return null;
  return Math.round((own / (own + competitorFacings)) * 1000) / 10;
}

export async function queueCustomerContact(args: { customerId: string; name: string; role?: string; phone?: string; email?: string; isBuyer?: boolean; isPrimary?: boolean }) {
  const clientRequestId = createClientRequestId('customer_contacts');
  await syncEngine.queueSync('customer_contacts', clientRequestId, 'create', { ...args }, clientRequestId);
  return clientRequestId;
}

export async function queueDeliverySignature(args: { deliveryId: string; signerName: string; strokes: number[][][]; width: number; height: number }) {
  const clientRequestId = createClientRequestId('delivery_signatures');
  // signature evidence (2026-12-24): where and on which device it was signed; location is best effort and never blocks signing
  let latitude: number | null = null; let longitude: number | null = null;
  try {
    const { deviceService } = require('./device');
    const loc = await Promise.race([deviceService.getCurrentLocation(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))]) as any;
    latitude = loc?.latitude ?? null; longitude = loc?.longitude ?? null;
  } catch { /* no fix: signed without location */ }
  const { Platform } = require('react-native');
  const device = `${Platform.OS} ${String(Platform.Version || '')}`.trim();
  await syncEngine.queueSync('delivery_signatures', clientRequestId, 'create', { ...args, latitude, longitude, device, capturedAt: new Date().toISOString() }, clientRequestId);
  return clientRequestId;
}
