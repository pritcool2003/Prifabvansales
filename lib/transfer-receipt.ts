/**
 * Receipt input rules for warehouse transfers (M4.4.4). `receivedQty` sent to the server is the CUMULATIVE total received for a line,
 * so an input may never be below what is already received nor above what was dispatched. The server re-checks everything
 * (OVER_RECEIPT, INVALID_QUANTITY, UNKNOWN_ITEM); this only avoids sending requests that are certain to be refused.
 */
export function validateReceiptTarget(raw: string, alreadyReceived: number, dispatched: number): string | null {
  const text = String(raw ?? '').trim();
  if (text === '') return 'Enter a quantity';
  if (!/^\d+$/.test(text)) return 'Whole units only';
  const value = Number(text);
  if (value < alreadyReceived) return `Cannot be less than the ${alreadyReceived} already received`;
  if (value > dispatched) return `Cannot exceed the ${dispatched} dispatched`;
  return null;
}

export const LEDGER_MOVEMENT_LABELS: Record<string, string> = {
  WH_TRANSFER_DISPATCH: 'Dispatched from source',
  WH_TRANSFER_RECEIPT: 'Received at target',
  WH_TRANSFER_SHORTAGE_RETURN: 'Shortage returned to source',
  WH_TRANSFER_WRITE_OFF: 'Shortage written off (stock ledger only)'
};
