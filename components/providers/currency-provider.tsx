'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { currencyManager, Currency, currencies } from '@/lib/currency';

interface CurrencyContextType {
  currentCurrency: string;
  setCurrency: (currency: string) => void;
  formatAmount: (amount: number, currencyCode?: string) => string;
  convertAmount: (amount: number, fromCurrency: string, toCurrency: string) => number;
  currencies: Currency[];
  getCurrencyInfo: () => Currency;
}

const CurrencyContext = createContext<CurrencyContextType | undefined>(undefined);

export function CurrencyProvider({ children }: { children: React.ReactNode }) {
  const [currentCurrency, setCurrentCurrency] = useState(currencyManager.getCurrency());

  useEffect(() => {
    const unsubscribe = currencyManager.subscribe((currency) => {
      setCurrentCurrency(currency);
    });

    return unsubscribe;
  }, []);

  const setCurrency = useCallback((currency: string) => {
    currencyManager.setCurrency(currency);
  }, []);

  const formatAmount = useCallback((amount: number, currencyCode?: string) => {
    return currencyManager.formatAmount(amount, currencyCode);
  }, []);

  const convertAmount = useCallback((amount: number, fromCurrency: string, toCurrency: string) => {
    return currencyManager.convertAmount(amount, fromCurrency, toCurrency);
  }, []);

  const getCurrencyInfo = useCallback(() => {
    return currencyManager.getCurrencyInfo();
  }, []);

  const value = useMemo(() => ({
    currentCurrency,
    setCurrency,
    formatAmount,
    convertAmount,
    currencies,
    getCurrencyInfo
  }), [currentCurrency, setCurrency, formatAmount, convertAmount, getCurrencyInfo]);

  return (
    <CurrencyContext.Provider value={value}>
      {children}
    </CurrencyContext.Provider>
  );
}

export function useCurrency() {
  const context = useContext(CurrencyContext);
  if (context === undefined) {
    throw new Error('useCurrency must be used within a CurrencyProvider');
  }
  return context;
}
