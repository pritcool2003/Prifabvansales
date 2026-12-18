'use client';

import { useState } from 'react';
import { Check, ChevronsUpDown, Globe } from 'lucide-react';
import { Button } from './button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem } from './command';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { cn } from '@/lib/utils';
import { useCurrency } from '@/components/providers/currency-provider';

export function CurrencySelector() {
  const [open, setOpen] = useState(false);
  const { currentCurrency, setCurrency, currencies, getCurrencyInfo } = useCurrency();
  const currentInfo = getCurrencyInfo();

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-[200px] justify-between"
        >
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4" />
            <span>{currentInfo.symbol} {currentInfo.code}</span>
          </div>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[200px] p-0">
        <Command>
          <CommandInput placeholder="Search currency..." />
          <CommandEmpty>No currency found.</CommandEmpty>
          <CommandGroup>
            {currencies.map((currency) => (
              <CommandItem
                key={currency.code}
                value={currency.code}
                onSelect={(value) => {
                  setCurrency(value.toUpperCase());
                  setOpen(false);
                }}
              >
                <Check
                  className={cn(
                    'mr-2 h-4 w-4',
                    currentCurrency === currency.code ? 'opacity-100' : 'opacity-0'
                  )}
                />
                <div className="flex items-center justify-between w-full">
                  <span>{currency.symbol} {currency.code}</span>
                  <span className="text-sm text-gray-500">{currency.name}</span>
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        </Command>
      </PopoverContent>
    </Popover>
  );
}