'use client';

/** Arabic (2026-12-26): the real language choice and what it covers. The page used to have switches that changed nothing. */
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/contexts/LanguageContext';

const COVERED = [
  ['Office app', 'Menus, pages, forms, messages and dates, read from right to left.'],
  ['Phone app', 'All screens and messages. Chosen on the phone under More.'],
  ['Help articles', 'Every built-in article has an Arabic version.'],
  ['Invoices and receipts', 'Printed in English and Arabic together. The Arabic product and customer names come from their own records.'],
];

export default function ArabicSupportPage() {
  const { language, setLanguage } = useLanguage();
  return (
    <div className="p-6 space-y-6 max-w-3xl">
      <div>
        <h1 className="text-3xl font-bold text-foreground">Arabic Support</h1>
        <p className="text-muted-foreground mt-1">The language is chosen for each person and browser.</p>
      </div>
      <Card>
        <CardHeader><CardTitle>Language</CardTitle><CardDescription>Names, codes and notes stay as they were typed.</CardDescription></CardHeader>
        <CardContent className="flex gap-3" translate="no">
          <Button variant={language === 'en' ? 'default' : 'outline'} aria-pressed={language === 'en'} onClick={() => setLanguage('en')}><span translate="no">English</span></Button>
          <Button variant={language === 'ar' ? 'default' : 'outline'} aria-pressed={language === 'ar'} onClick={() => setLanguage('ar')}><span translate="no">العربية</span></Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>What is in Arabic</CardTitle></CardHeader>
        <CardContent><dl className="divide-y divide-border">{COVERED.map(([name, text]) => <div key={name} className="py-3"><dt className="font-medium">{name}</dt><dd className="text-sm text-muted-foreground">{text}</dd></div>)}</dl></CardContent>
      </Card>
    </div>
  );
}
