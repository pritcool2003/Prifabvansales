/**
 * Card payment terminal boundary (stakeholder spec gap #14, mPOS).
 *
 * Screens record card collections through a PaymentTerminal, never through a vendor SDK directly, the same pattern as the
 * printer adapters. Shipped provider:
 *  - `external` (ManualExternalTerminal): the salesman takes the card on a standalone bank terminal (Network International,
 *    Magnati, Geidea, ...) and keys in the approval code and card last 4 digits from the terminal slip. Nothing is charged by the app.
 * An integrated SDK provider (app-to-app intent or Bluetooth mPOS) implements the same interface in a custom native build once a
 * bank/acquirer contract and its SDK are available; until then it is not registered, and the app never pretends to charge a card.
 * Card numbers are never collected: only the last 4 digits printed on the slip.
 */
export interface CardChargeRequest { amount: number; currency: 'AED'; reference: string }
export interface CardChargeResult {
  approved: boolean;
  provider: string;
  authCode: string;
  cardLast4: string;
  terminalReference?: string;
  /** encoded into the collection's reference number, as the server and reports already read it */
  referenceNumber: string;
}
export interface ManualSlipEntry { provider: string; authCode: string; cardLast4: string; slipReference?: string }

export interface PaymentTerminal {
  readonly id: string;
  readonly integrated: boolean; // true = the app itself drives the terminal
  isAvailable(): Promise<boolean>;
  charge(request: CardChargeRequest, slip?: ManualSlipEntry): Promise<CardChargeResult>;
}

export class PaymentTerminalError extends Error {
  constructor(public code: 'INVALID_SLIP' | 'DECLINED' | 'UNAVAILABLE' | 'INVALID_AMOUNT', message: string) { super(message); }
}

const AUTH_CODE_RE = /^[A-Z0-9]{6}$/; // ISO 8583 field 38 approval code: 6 alphanumeric characters
const LAST4_RE = /^\d{4}$/;
const clean = (s: string | undefined) => String(s ?? '').replace(/[|]/g, ' ').trim();

export function validateSlip(slip: ManualSlipEntry | undefined): { ok: true; slip: ManualSlipEntry } | { ok: false; error: string } {
  if (!slip) return { ok: false, error: 'Enter the approval code and card last 4 digits from the terminal slip.' };
  const authCode = clean(slip.authCode).toUpperCase();
  const cardLast4 = clean(slip.cardLast4);
  if (!AUTH_CODE_RE.test(authCode)) return { ok: false, error: 'The approval (auth) code is the 6 letters or digits on the terminal slip.' };
  if (!LAST4_RE.test(cardLast4)) return { ok: false, error: 'Card last 4 must be exactly 4 digits. Never enter the full card number.' };
  return { ok: true, slip: { provider: clean(slip.provider) || 'external', authCode, cardLast4, slipReference: clean(slip.slipReference) || undefined } };
}

export function encodeReference(r: { provider: string; authCode: string; cardLast4: string; terminalReference?: string }): string {
  return [`provider:${r.provider}`, `auth:${r.authCode}`, `last4:${r.cardLast4}`, r.terminalReference ? `ref:${r.terminalReference}` : ''].filter(Boolean).join('|');
}

export class ManualExternalTerminal implements PaymentTerminal {
  readonly id = 'external';
  readonly integrated = false;
  async isAvailable() { return true; }
  async charge(request: CardChargeRequest, slip?: ManualSlipEntry): Promise<CardChargeResult> {
    if (!(Number.isFinite(request.amount) && request.amount > 0)) throw new PaymentTerminalError('INVALID_AMOUNT', 'The card amount must be greater than zero.');
    const check = validateSlip(slip);
    if (!check.ok) throw new PaymentTerminalError('INVALID_SLIP', check.error);
    const s = check.slip;
    const result = { provider: s.provider, authCode: s.authCode, cardLast4: s.cardLast4, terminalReference: s.slipReference };
    return { approved: true, ...result, referenceNumber: encodeReference(result) };
  }
}

const registry = new Map<string, PaymentTerminal>([['external', new ManualExternalTerminal()]]);
export const paymentTerminals = {
  register(terminal: PaymentTerminal) { registry.set(terminal.id, terminal); },
  get(id = 'external'): PaymentTerminal { return registry.get(id) ?? (registry.get('external') as PaymentTerminal); },
  list: () => [...registry.values()],
};
