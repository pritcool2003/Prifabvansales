# Printer Compatibility Matrix

Printing goes through the **Printing Framework** (`printerService`). Validate hardware separately from PDF/share (which use document output / Expo Print & Sharing).

## Software paths (must pass without hardware)

| Path | 58mm | 80mm | Result |
|------|------|------|--------|
| HTML thermal preview | ☐ | ☐ | |
| PDF A4 generate | ☐ | n/a | |
| Share sheet | ☐ | ☐ | |
| Offline snapshot preview | ☐ | ☐ | |

## Bluetooth ESC/POS hardware

| Printer model | Paper | Android device | Discover | Connect | Test print | Invoice print | Queue retry | Notes | Result |
|---------------|-------|----------------|----------|---------|------------|---------------|-------------|-------|--------|
| (candidate 1) | 80mm | | | | | | | | |
| (candidate 2) | 58mm | | | | | | | | |

## Known implementation notes

- Default adapter: ESC/POS Bluetooth reference (`PRINTING.md`).  
- Native Bluetooth transport may report `NATIVE_MODULE_MISSING` without custom native module — treat as environment limitation; document in pilot known issues.  
- Do not call vendor SDKs from screens.  

## Pass rule for Pilot

At least **one** device+printer pair successfully prints an invoice test **or** explicit written waiver that Pilot uses PDF/share only.
