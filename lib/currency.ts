// Currency management utility
export interface Currency {
  code: string;
  name: string;
  symbol: string;
  rate: number; // Rate relative to AED
}

export const currencies: Currency[] = [
  { code: 'AED', name: 'UAE Dirham', symbol: 'د.إ', rate: 1 },
  { code: 'USD', name: 'US Dollar', symbol: '$', rate: 0.272 },
  { code: 'EUR', name: 'Euro', symbol: '€', rate: 0.248 },
  { code: 'GBP', name: 'British Pound', symbol: '£', rate: 0.214 },
  { code: 'SAR', name: 'Saudi Riyal', symbol: 'ر.س', rate: 1.02 },
  { code: 'QAR', name: 'Qatari Riyal', symbol: 'ر.ق', rate: 0.99 },
  { code: 'KWD', name: 'Kuwaiti Dinar', symbol: 'د.ك', rate: 0.084 },
  { code: 'BHD', name: 'Bahraini Dinar', symbol: '.د.ب', rate: 0.103 },
  { code: 'OMR', name: 'Omani Rial', symbol: 'ر.ع.', rate: 0.105 }
];

class CurrencyManager {
  private currentCurrency: string = 'AED';
  private listeners: ((currency: string) => void)[] = [];

  constructor() {
    // Load from localStorage on initialization
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('selectedCurrency');
      if (saved) {
        this.currentCurrency = saved;
      }
    }
  }

  setCurrency(currencyCode: string) {
    this.currentCurrency = currencyCode;
    
    // Save to localStorage
    if (typeof window !== 'undefined') {
      localStorage.setItem('selectedCurrency', currencyCode);
    }
    
    // Notify all listeners
    this.listeners.forEach(listener => listener(currencyCode));
  }

  getCurrency(): string {
    return this.currentCurrency;
  }

  getCurrencyInfo(): Currency {
    return currencies.find(c => c.code === this.currentCurrency) || currencies[0];
  }

  subscribe(listener: (currency: string) => void) {
    this.listeners.push(listener);
    
    // Return unsubscribe function
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  formatAmount(amount: number, currencyCode?: string): string {
    const currency = currencyCode 
      ? currencies.find(c => c.code === currencyCode) 
      : this.getCurrencyInfo();
    
    if (!currency) return amount.toString();

    // Convert from AED to target currency if needed
    const convertedAmount = currencyCode && currencyCode !== 'AED' 
      ? amount * currency.rate 
      : amount;

    return new Intl.NumberFormat('en-AE', {
      style: 'currency',
      currency: currency.code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(convertedAmount);
  }

  convertAmount(amount: number, fromCurrency: string, toCurrency: string): number {
    if (fromCurrency === toCurrency) return amount;
    
    const fromRate = currencies.find(c => c.code === fromCurrency)?.rate || 1;
    const toRate = currencies.find(c => c.code === toCurrency)?.rate || 1;
    
    // Convert to AED first, then to target currency
    const aedAmount = fromCurrency === 'AED' ? amount : amount / fromRate;
    return toCurrency === 'AED' ? aedAmount : aedAmount * toRate;
  }
}

export const currencyManager = new CurrencyManager();