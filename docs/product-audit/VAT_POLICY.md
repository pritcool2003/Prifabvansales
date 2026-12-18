# UAE VAT calculation and rounding policy (M4.7)

Implementation: `server/services/vatService.js`. Tests: `server/vat.test.js` (6) and the VAT tests in `server/m3.test.js`.

## Policy
1. **Currency unit.** AED, two decimals. Rounding is half-up (0.005 -> 0.01), done with exponent notation to avoid binary float errors (`roundCurrency`).
2. **Rates.** STANDARD5 = 5%, ZERO = 0% (taxable at 0%), EXEMPT = 0% (outside the taxable amount for the VAT return; kept on the line for reporting). A per-product `vatPercentage` overrides the class.
3. **Exclusive pricing (default).** `ex = round(qty*price - lineDiscount)`, `vat = round(ex * rate)`, `inc = ex + vat`.
4. **Inclusive pricing.** `inc = round(qty*price - lineDiscount)`, `ex = round(inc / (1+rate))`, `vat = inc - ex`, so ex + vat always equals the shelf price.
5. **Discounts.** A line discount and an invoice-level discount both reduce the taxable value. The invoice discount is split across lines in proportion to line value (largest remainder, in fils), so the shares add up exactly, and it is applied before VAT.
6. **Invoice totals.** VAT is rounded per line and the rounded line amounts are summed (the invoice VAT is not 5% of the subtotal). The breakdown is reported per rate.
7. **Returns / credit notes.** A return line that traces back to an invoiced line uses *cumulative proportional credit*: each return credits `round(orig * (prior+qty)/origQty) - round(orig * prior/origQty)`, for both ex-VAT and VAT. Any sequence of partial returns that adds up to the invoiced quantity credits exactly the original ex-VAT and VAT, never more. (Before M4 each return was priced per unit, so returning 3 units one at a time on a line of 3 x 10.10 credited VAT of 1.53 against 1.52 invoiced.) Returns with no invoice reference fall back to the per-line calculation.
8. **Debit notes.** Same line arithmetic as invoices. A bounce-charge debit note carries no VAT.

## FTA check
Reviewed through the FTA publications found on tax.gov.ae (search 2026-11-06). I could not open the full texts of the guides in this session, so this is a summary of search excerpts. It needs checking against the full texts and the current Executive Regulation:
- A fractional fils is rounded to two decimals, going up at half or more (FTA taxable person guide) - matches rule 1.
- A tax invoice must show any discount, the gross amount payable and the VAT in AED (Cabinet Decision 52 of 2017, art. 59) - the invoice shows discount, ex-VAT, VAT and total.
- A Tax Credit Note is issued when output tax charged exceeds the tax due (art. 60). Required contents: the words "Tax Credit Note", supplier and recipient TRN, date, the original and corrected value and the VAT difference, and the reason.
- FTA software requirements: rounding must follow simple arithmetic rules and be disclosed.

## Not covered / open
- Invoice-level discount is not re-apportioned on returns (the return uses the original line's net value, which already includes the discount share if it was stored on the order item). To be confirmed with an accountant.
- Credit-days based due dates for aging are not modelled; aging uses the invoice date.
- Reverse charge, designated zones and excise are not implemented.
- Whether the printed credit note layout meets art. 60 field by field has not been checked.
