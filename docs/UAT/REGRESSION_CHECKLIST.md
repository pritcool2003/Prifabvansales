# Regression Checklist

Run after every Critical/High fix on a release branch and before Pilot/Production promotion.

## Automated (mandatory)

- [ ] `npm run typecheck`  
- [ ] `npm run typecheck:mobile`  
- [ ] `npm run test:security`  
- [ ] `npm run test:smoke`  
- [ ] `node mobile-app/scripts/device-framework-smoke.js`  
- [ ] `node mobile-app/scripts/ops-framework-smoke.js`  

## Manual smoke (mandatory)

- [ ] Web login ADMIN  
- [ ] Mobile login SALESMAN  
- [ ] Create order (online)  
- [ ] Print Preview PDF  
- [ ] Collection create  
- [ ] Return create  
- [ ] Day End settlement (or dry-run path if shift rules block)  
- [ ] Sync pending clears  

## Financial freeze guard

- [ ] No unintended edits under VAT / pricing / promotion / returns settlement engines  
- [ ] Spot-check one invoice VAT total vs known fixture  

## Framework freeze guard

- [ ] Screens still do not import Expo Camera/ImagePicker/Location/Notifications directly  
- [ ] Print Preview still uses `printerService` / document services only  

## Sign-off

Build: ______ Tester: ______ Date: ______
