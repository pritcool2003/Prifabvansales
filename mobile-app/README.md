# Vansales Executive Mobile App

React Native/Expo field app for van sales executives. It connects to the back-office API and supports the current pilot workflows for route execution, customer lookup, order entry, collections, returns, van stock visibility, day close, sync status, and print preview.

## Current Capability

Implemented:

- JWT login with token storage through the shared storage wrapper.
- Dashboard, route, customers, orders, collections, returns, van stock, performance, day start/end, sync center, and print preview screens.
- Native offline storage using WatermelonDB with SQLite in custom dev client/native builds.
- Local order creation with temporary order number, VAT display, stock reservation, and sync queue.
- Barcode scanning on native mobile through Expo Camera.
- GPS/geofence validation for route check-in/check-out.
- Return capture with original sale reference and photo evidence.
- Collection capture for cash, cheque, bank transfer, and external terminal card references.
- End-of-day settlement submission with cash variance and stock count details.
- Push notification registration foundation for native builds.

Not yet implemented as production features:

- Biometric/Face ID/fingerprint unlock.
- 72-hour offline biometric session policy.
- Real Bluetooth thermal printer bridge.
- Network International, Stripe Terminal, or other mPOS SDK flow.
- Voice order, offline Gemma assistant, or production AI product suggestions.
- Full Arabic app UI.

## Runtime Notes

Web preview and Expo Go are useful for quick UI checks, but they do not represent the full native offline behavior.

Use a custom dev client or native build for:

- WatermelonDB SQLite persistence
- Background sync/background location
- Push notifications
- Camera and barcode scanning
- Any future printer or mPOS native bridge

## Project Structure

```text
src/components/     Shared mobile components
src/contexts/       Authentication context
src/database/       WatermelonDB schema, adapter, models, migrations
src/navigation/     React Navigation setup
src/repositories/   Local data repositories
src/screens/        Mobile screens by workflow
src/services/       API, sync, location, notifications, printing stubs
src/store/          Redux setup and slices
src/theme/          Shared theme values
src/ui/             Small shared UI helpers
src/utils/          Runtime and storage utilities
```

## Run Locally

From the repository root, start the API server first:

```bash
npm run server
```

Then start the mobile preview:

```bash
cd mobile-app
npm run web
```

Default endpoints:

- API server: `http://localhost:3001`
- Mobile web preview: `http://localhost:3002`

For native:

```bash
cd mobile-app
npm run android
npm run ios
```

## Environment

The mobile API base URL is read from:

```env
EXPO_PUBLIC_API_URL=http://localhost:3001
```

Use a device-reachable host instead of `localhost` when testing on a physical phone.

## Build Commands

```bash
npm run build:android
npm run build:ios
```

Store submission still requires EAS project credentials, native-device QA, environment configuration, and production privacy/security review.
