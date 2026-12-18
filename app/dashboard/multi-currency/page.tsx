'use client';

import { useState, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { 
  DollarSign,
  TrendingUp,
  TrendingDown,
  RefreshCw,
  Calculator,
  Globe,
  ArrowRightLeft
} from 'lucide-react';

interface CurrencyRate {
  code: string;
  name: string;
  rate: number;
  change: number;
  lastUpdated: string;
  flag: string;
}

interface CurrencyConversion {
  from: string;
  to: string;
  amount: number;
  result: number;
}

export default function MultiCurrencyPage() {
  const [currencyRates, setCurrencyRates] = useState<CurrencyRate[]>([]);
  const [loading, setLoading] = useState(true);
  const [conversion, setConversion] = useState<CurrencyConversion>({
    from: 'AED',
    to: 'USD',
    amount: 1000,
    result: 0
  });

  useEffect(() => {
    // Mock currency data
    setTimeout(() => {
      setCurrencyRates([
        {
          code: 'USD',
          name: 'US Dollar',
          rate: 0.272,
          change: 0.15,
          lastUpdated: new Date().toISOString(),
          flag: '🇺🇸'
        },
        {
          code: 'EUR',
          name: 'Euro',
          rate: 0.248,
          change: -0.08,
          lastUpdated: new Date().toISOString(),
          flag: '🇪🇺'
        },
        {
          code: 'GBP',
          name: 'British Pound',
          rate: 0.214,
          change: 0.22,
          lastUpdated: new Date().toISOString(),
          flag: '🇬🇧'
        },
        {
          code: 'SAR',
          name: 'Saudi Riyal',
          rate: 1.02,
          change: 0.05,
          lastUpdated: new Date().toISOString(),
          flag: '🇸🇦'
        },
        {
          code: 'QAR',
          name: 'Qatari Riyal',
          rate: 0.99,
          change: -0.12,
          lastUpdated: new Date().toISOString(),
          flag: '🇶🇦'
        },
        {
          code: 'KWD',
          name: 'Kuwaiti Dinar',
          rate: 0.084,
          change: 0.18,
          lastUpdated: new Date().toISOString(),
          flag: '🇰🇼'
        },
        {
          code: 'BHD',
          name: 'Bahraini Dinar',
          rate: 0.103,
          change: 0.09,
          lastUpdated: new Date().toISOString(),
          flag: '🇧🇭'
        },
        {
          code: 'OMR',
          name: 'Omani Rial',
          rate: 0.105,
          change: 0.11,
          lastUpdated: new Date().toISOString(),
          flag: '🇴🇲'
        }
      ]);
      setLoading(false);
    }, 1000);
  }, []);

  const calculateConversion = () => {
    const fromRate = currencyRates.find(rate => rate.code === conversion.from)?.rate || 1;
    const toRate = currencyRates.find(rate => rate.code === conversion.to)?.rate || 1;
    
    let result: number;
    if (conversion.from === 'AED') {
      result = conversion.amount * toRate;
    } else if (conversion.to === 'AED') {
      result = conversion.amount / fromRate;
    } else {
      // Convert through AED
      const aedAmount = conversion.amount / fromRate;
      result = aedAmount * toRate;
    }
    
    setConversion(prev => ({ ...prev, result }));
  };

  useEffect(() => {
    if (currencyRates.length > 0) {
      calculateConversion();
    }
  }, [conversion.from, conversion.to, conversion.amount, currencyRates]);

  const formatCurrency = (amount: number, currency: string) => {
    return new Intl.NumberFormat('en-AE', {
      style: 'currency',
      currency: currency === 'AED' ? 'AED' : 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 4
    }).format(amount);
  };

  const formatTime = (dateString: string) => {
    return new Date(dateString).toLocaleTimeString('en-AE', {
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  if (loading) {
    return (
      <div className="p-6">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {[...Array(8)].map((_, i) => (
            <Card key={i}>
              <CardHeader>
                <div className="h-4 bg-muted rounded animate-pulse mb-2"></div>
                <div className="h-3 bg-muted rounded animate-pulse"></div>
              </CardHeader>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Multi-Currency Management</h1>
          <p className="text-muted-foreground mt-1">Monitor exchange rates and manage multi-currency transactions</p>
        </div>
        <Button className="flex items-center gap-2">
          <RefreshCw className="h-4 w-4" />
          Refresh Rates
        </Button>
      </div>

      {/* Currency Converter */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Calculator className="h-5 w-5 text-blue-600" />
            Currency Converter
          </CardTitle>
          <CardDescription>Convert between different currencies</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-5 gap-4 items-end">
            <div className="space-y-2">
              <Label htmlFor="amount">Amount</Label>
              <Input
                id="amount"
                type="number"
                value={conversion.amount}
                onChange={(e) => setConversion(prev => ({ ...prev, amount: parseFloat(e.target.value) || 0 }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="from">From</Label>
              <select
                id="from"
                value={conversion.from}
                onChange={(e) => setConversion(prev => ({ ...prev, from: e.target.value }))}
                className="w-full px-3 py-2 border border-border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="AED">AED - UAE Dirham</option>
                {currencyRates.map((rate) => (
                  <option key={rate.code} value={rate.code}>
                    {rate.code} - {rate.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-center">
              <ArrowRightLeft className="h-6 w-6 text-muted-foreground" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="to">To</Label>
              <select
                id="to"
                value={conversion.to}
                onChange={(e) => setConversion(prev => ({ ...prev, to: e.target.value }))}
                className="w-full px-3 py-2 border border-border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="AED">AED - UAE Dirham</option>
                {currencyRates.map((rate) => (
                  <option key={rate.code} value={rate.code}>
                    {rate.code} - {rate.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label>Result</Label>
              <div className="px-3 py-2 bg-muted border border-border rounded-md">
                <span className="font-semibold text-green-600">
                  {conversion.result.toFixed(4)} {conversion.to}
                </span>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Exchange Rates */}
      <div>
        <h2 className="text-xl font-semibold mb-4">Exchange Rates (Base: AED)</h2>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {currencyRates.map((rate) => (
            <Card key={rate.code} className="hover:shadow-lg transition-shadow">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-2xl">{rate.flag}</span>
                    <div>
                      <CardTitle className="text-lg">{rate.code}</CardTitle>
                      <CardDescription className="text-sm">{rate.name}</CardDescription>
                    </div>
                  </div>
                  <Badge variant={rate.change >= 0 ? 'default' : 'destructive'} className="flex items-center gap-1">
                    {rate.change >= 0 ? (
                      <TrendingUp className="h-3 w-3" />
                    ) : (
                      <TrendingDown className="h-3 w-3" />
                    )}
                    {Math.abs(rate.change)}%
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  <div>
                    <p className="text-sm font-medium text-foreground">Exchange Rate</p>
                    <p className="text-2xl font-bold text-blue-600">
                      {rate.rate.toFixed(4)}
                    </p>
                    <p className="text-xs text-muted-foreground">1 AED = {rate.rate.toFixed(4)} {rate.code}</p>
                  </div>
                  <div className="pt-2 border-t">
                    <p className="text-xs text-muted-foreground">
                      Last updated: {formatTime(rate.lastUpdated)}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {/* Quick Conversions */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Globe className="h-5 w-5 text-green-600" />
            Quick Conversions
          </CardTitle>
          <CardDescription>Common conversion amounts</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-3">
            {[100, 1000, 10000].map((amount) => (
              <div key={amount} className="space-y-3">
                <h3 className="font-semibold text-lg">AED {amount.toLocaleString()}</h3>
                <div className="space-y-2">
                  {currencyRates.slice(0, 4).map((rate) => (
                    <div key={rate.code} className="flex items-center justify-between text-sm">
                      <span className="flex items-center gap-2">
                        <span>{rate.flag}</span>
                        <span>{rate.code}</span>
                      </span>
                      <span className="font-medium">
                        {(amount * rate.rate).toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}