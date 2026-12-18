# Sales Executive User Manual

**App:** Vansales Executive (mobile)  
**Package:** `com.vansales.executive`

## First-time setup

1. Install the company APK (not Expo Go).  
2. Connect to internet.  
3. Login with your salesman account.  
4. Allow sync to finish (Sync icon / Sync Center).  
5. Start your day (**Day Start**).  

## Daily flow

1. **Day Start** — odometer / vehicle notes.  
2. **Route** — today’s customers.  
3. At each stop — open customer, check in if required.  
4. **New Order** — select products; prices may be customer-specific; promotions and VAT calculate automatically.  
5. Optional **barcode** scan to find SKUs.  
6. After order — **Print Preview** for PDF/share; thermal print if printer paired.  
7. **Collections** — record payments.  
8. **Returns** — capture with photo evidence when needed.  
9. **Day End** — settlement (cash/stock variance). Sync before ending if possible.  
10. **Logout** only after sync is clean.  

## Offline

- You must login **online** at least once.  
- Orders/collections/returns can be captured offline on native builds and sync later.  
- Always sync when connectivity returns; check **Sync Center**.  

## More menu

Van Stock, Deliveries, Expenses, Promotions, Performance, Merchandising, Load Planning, Warehouse, Vehicle, Profile, Sync Center.

## Permissions

| Permission | Why |
|------------|-----|
| Location | Route tracking / visits |
| Camera | Returns, merchandising, barcodes |
| Photos/Gallery | Select existing evidence photos |
| Notifications | Push alerts (when enabled) |

## Troubleshooting (quick)

| Symptom | Try |
|---------|-----|
| Cannot create order in Expo Go | Use company APK |
| Sync stuck | Open Sync Center; reconnect; contact support with time |
| Printer not found | Use PDF/share; see supervisor for pairing |
| Wrong price | Confirm customer selected; sync master data |

Full help: `TROUBLESHOOTING_GUIDE.md`.
