// All documents are kept in AED. (This file used to hold fixed exchange rates and a currency choice that changed only the symbol.)
const aed = new Intl.NumberFormat('en-AE', { style: 'currency', currency: 'AED', minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const formatAmount = (amount: number) => aed.format(Number(amount) || 0);
