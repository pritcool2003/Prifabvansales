'use client';

import { useLanguage } from '@/contexts/LanguageContext';
import { Button } from '@/components/ui/button';
import { Languages } from 'lucide-react';

export function LanguageToggle({ className }: { className?: string }) {
    const { language, setLanguage } = useLanguage();

    const toggleLanguage = () => {
        setLanguage(language === 'en' ? 'ar' : 'en');
    };

    return (
        <Button
            variant="ghost"
            size="sm"
            onClick={toggleLanguage}
            className={className ?? 'gap-2'}
            aria-label={language === 'en' ? 'Switch language to Arabic' : 'Switch language to English'}
        >
            <Languages className="h-[15px] w-[15px] shrink-0" />
            <span translate="no" lang={language === 'en' ? 'ar' : 'en'} className="text-[13px] font-medium">
                {language === 'en' ? 'العربية' : 'English'}
            </span>
        </Button>
    );
}
