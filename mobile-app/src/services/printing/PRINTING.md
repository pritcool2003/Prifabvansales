# Enterprise Printing Framework

Vendor-independent thermal printing for the Vansales mobile app.

## Architecture

```
Financial Engine (unchanged)
        ↓
InvoiceDocumentDTO
        ↓
Document Renderer (HTML A4 / thermal 58|80)
        ↓
PrinterService (facade + queue + config)
        ↓
PrinterFactory
        ↓
PrinterAdapter (interface)
        ↓
EscPosBluetoothAdapter (default)  |  future Zebra/Epson/Sunmi/...
        ↓
BluetoothTransport (optional native module)
        ↓
Physical printer
```

Screens must call `printerService` only. Never import vendor SDKs in UI code.

## Key types

| Type | Role |
|------|------|
| `PrinterAdapter` | Vendor contract |
| `PrinterFactory` | Selects adapter from `printerType` |
| `PrinterConfiguration` | Default printer, paper width, retries |
| `PrintJob` / `PrintQueue` | Offline queue + retry |
| `PrintError` | Typed recoverable/non-recoverable errors |
| `PrinterCapability` | Feature detection |

## Default adapter

`escpos` → `EscPosBluetoothAdapter`

- Encodes `InvoiceDocumentDTO` to ESC/POS using **recorded** totals only
- Paper widths: **58mm** and **80mm**
- Transport: optional `react-native-bluetooth-classic` (custom native build)

If the native module is missing (Expo Go), discover/connect/print fail with `NATIVE_MODULE_MISSING` and clear messaging — never fake success.

## Configuration

Stored in AsyncStorage key `printing:configuration:v1`.

```ts
await printerService.updateConfiguration({
  printerType: 'escpos',
  paperWidthMm: 80,
  autoReconnect: true,
  defaultPrinterAddress: 'XX:XX:XX:XX:XX:XX',
});
```

Future backend field: `companySettings.printerType` can call the same API.

## How to add a vendor adapter

1. Create `adapters/ZebraAdapter.ts` implementing `PrinterAdapter`.
2. Register:

```ts
import { PrinterFactory } from '../PrinterFactory';
PrinterFactory.register('zebra', () => new ZebraAdapter());
```

3. Set configuration `printerType: 'zebra'`.

**Do not change** Create Order, VAT, Preview, or Invoice screens beyond calling `printerService`.

Suggested future types already reserved: `zebra`, `epson`, `sunmi`, `star`, `bixolon`, `usb`, `network`, `cloud`.

## Offline printing

If print fails with a recoverable error (`NOT_CONNECTED`, `PRINTER_DISCONNECTED`, …), `printDocument(..., { enqueueIfOffline: true })` queues the job. Call `printerService.processQueue()` after reconnect.

## Preview / PDF / Thermal parity

| Channel | Source of money values |
|---------|------------------------|
| Preview HTML | `InvoiceDocumentDTO` or server print template |
| PDF | Same HTML |
| Thermal ESC/POS | Same DTO fields via `encodeInvoiceDocument` |

No pricing/VAT/promotion recalculation in the print layer.

## Limitations

- iOS Bluetooth Classic support depends on the chosen native module / adapter.
- Image/logo raster ESC/POS not implemented in the reference adapter (`supportsImages() === false`).
- QR is printed as text payload unless a future adapter adds ESC/POS QR commands.
- Expo Go cannot talk to hardware printers; use a custom native build.

## Test checklist

1. Create offline order → Preview & Share → totals match cart engine output.
2. PDF share → same totals.
3. Discover → Connect → Test print.
4. Print invoice → totals match preview.
5. Disconnect printer → Print → job queued → reconnect → `processQueue()`.
