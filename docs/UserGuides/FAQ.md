# FAQ

**Q: Can I use Expo Go for field work?**  
A: No. Offline WatermelonDB modules require a custom/EAS native build.

**Q: Can I login without internet?**  
A: No. Login requires connectivity. After login/sync, many field actions work offline.

**Q: Why is the price different from the price list?**  
A: Customer-specific pricing and promotions may apply.

**Q: Does the app support Arabic UI?**  
A: Full Arabic mobile UI is not implemented. Some print templates support bilingual content where configured.

**Q: Can I take card payments via mPOS in-app?**  
A: mPOS SDK integration is not implemented. Record collections per available payment methods.

**Q: Bluetooth printer fails — can I still deliver documents?**  
A: Yes. Use Print Preview → PDF → Share. Thermal hardware is validated separately.

**Q: What is Sync Center?**  
A: Shows pending/failed offline work and lets you trigger sync.

**Q: Who approves returns?**  
A: Back-office Accountant/Admin paths as configured — not warehouse.

**Q: Where do I see settlements?**  
A: Mobile Day End submits them; back-office Settlements menu reviews them.

**Q: Is my data encrypted on the phone?**  
A: Auth tokens use SecureStore on native builds. Protect the device with OS lock.

**Q: How do I report a bug?**  
A: Use `docs/UAT/BUG_REPORT_TEMPLATE.md` fields (no passwords).
