'use client';

import { useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { 
  Languages,
  Globe,
  Type,
  FileText,
  Settings,
  CheckCircle,
  AlertCircle,
  Clock
} from 'lucide-react';

export default function ArabicSupportPage() {
  const [rtlEnabled, setRtlEnabled] = useState(false);
  const [arabicKeyboard, setArabicKeyboard] = useState(false);
  const [sampleText, setSampleText] = useState('');

  const arabicSamples = {
    customerName: 'محمد أحمد الشامسي',
    companyName: 'شركة الغرير للأغذية المحدودة',
    address: 'دبي، الإمارات العربية المتحدة',
    productName: 'كوكا كولا ٥٠٠ مل',
    description: 'مشروب غازي منعش بطعم الكولا الأصلي'
  };

  const features = [
    {
      title: 'Right-to-Left (RTL) Layout',
      titleAr: 'تخطيط من اليمين إلى اليسار',
      description: 'Complete RTL support for Arabic text display',
      descriptionAr: 'دعم كامل للتخطيط من اليمين إلى اليسار لعرض النص العربي',
      status: 'Available',
      icon: Type
    },
    {
      title: 'Arabic Font Support',
      titleAr: 'دعم الخطوط العربية',
      description: 'Optimized Arabic fonts for better readability',
      descriptionAr: 'خطوط عربية محسنة لقراءة أفضل',
      status: 'Available',
      icon: Type
    },
    {
      title: 'Bilingual Interface',
      titleAr: 'واجهة ثنائية اللغة',
      description: 'Switch between Arabic and English seamlessly',
      descriptionAr: 'التبديل بين العربية والإنجليزية بسلاسة',
      status: 'Available',
      icon: Languages
    },
    {
      title: 'Arabic Number Formatting',
      titleAr: 'تنسيق الأرقام العربية',
      description: 'Support for Arabic-Indic numerals',
      descriptionAr: 'دعم الأرقام العربية الهندية',
      status: 'Available',
      icon: FileText
    },
    {
      title: 'Date & Time Localization',
      titleAr: 'توطين التاريخ والوقت',
      description: 'Arabic calendar and time formats',
      descriptionAr: 'تنسيقات التقويم والوقت العربي',
      status: 'Available',
      icon: Globe
    },
    {
      title: 'Arabic Reports',
      titleAr: 'التقارير العربية',
      description: 'Generate reports in Arabic language',
      descriptionAr: 'إنشاء التقارير باللغة العربية',
      status: 'Coming Soon',
      icon: FileText
    }
  ];

  return (
    <div className={`p-6 space-y-6 ${rtlEnabled ? 'rtl' : 'ltr'}`} dir={rtlEnabled ? 'rtl' : 'ltr'}>
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">
            {rtlEnabled ? 'دعم اللغة العربية' : 'Arabic Language Support'}
          </h1>
          <p className="text-muted-foreground mt-1">
            {rtlEnabled 
              ? 'إعدادات وميزات دعم اللغة العربية' 
              : 'Arabic language settings and features'
            }
          </p>
        </div>
        <Button className="flex items-center gap-2">
          <Languages className="h-4 w-4" />
          {rtlEnabled ? 'إعدادات اللغة' : 'Language Settings'}
        </Button>
      </div>

      {/* Language Toggle */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Settings className="h-5 w-5 text-blue-600" />
            {rtlEnabled ? 'إعدادات اللغة' : 'Language Settings'}
          </CardTitle>
          <CardDescription>
            {rtlEnabled 
              ? 'تخصيص إعدادات دعم اللغة العربية'
              : 'Configure Arabic language support settings'
            }
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <Label htmlFor="rtl-toggle">
                {rtlEnabled ? 'تفعيل التخطيط من اليمين إلى اليسار' : 'Enable RTL Layout'}
              </Label>
              <p className="text-sm text-muted-foreground">
                {rtlEnabled 
                  ? 'تغيير اتجاه النص والواجهة للغة العربية'
                  : 'Change text direction and interface for Arabic'
                }
              </p>
            </div>
            <Switch
              id="rtl-toggle"
              checked={rtlEnabled}
              onCheckedChange={setRtlEnabled}
            />
          </div>

          <div className="flex items-center justify-between">
            <div>
              <Label htmlFor="arabic-keyboard">
                {rtlEnabled ? 'لوحة المفاتيح العربية' : 'Arabic Keyboard'}
              </Label>
              <p className="text-sm text-muted-foreground">
                {rtlEnabled 
                  ? 'تفعيل دعم لوحة المفاتيح العربية'
                  : 'Enable Arabic keyboard support'
                }
              </p>
            </div>
            <Switch
              id="arabic-keyboard"
              checked={arabicKeyboard}
              onCheckedChange={setArabicKeyboard}
            />
          </div>
        </CardContent>
      </Card>

      {/* Sample Text Input */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Type className="h-5 w-5 text-green-600" />
            {rtlEnabled ? 'اختبار النص العربي' : 'Arabic Text Testing'}
          </CardTitle>
          <CardDescription>
            {rtlEnabled 
              ? 'اختبر إدخال النص العربي وعرضه'
              : 'Test Arabic text input and display'
            }
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="sample-text">
              {rtlEnabled ? 'نص تجريبي' : 'Sample Text'}
            </Label>
            <Textarea
              id="sample-text"
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
              placeholder={rtlEnabled 
                ? 'اكتب نصاً عربياً هنا...'
                : 'Type Arabic text here...'
              }
              className={rtlEnabled ? 'text-right' : 'text-left'}
              rows={4}
            />
          </div>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>{rtlEnabled ? 'أمثلة النصوص العربية' : 'Arabic Text Examples'}</Label>
              <div className="space-y-2">
                {Object.entries(arabicSamples).map(([key, value]) => (
                  <Button
                    key={key}
                    variant="outline"
                    size="sm"
                    onClick={() => setSampleText(value)}
                    className={`w-full justify-start ${rtlEnabled ? 'text-right' : 'text-left'}`}
                  >
                    {value}
                  </Button>
                ))}
              </div>
            </div>
            
            <div className="space-y-2">
              <Label>{rtlEnabled ? 'معاينة النص' : 'Text Preview'}</Label>
              <div className={`p-4 border rounded-lg bg-muted min-h-[100px] ${rtlEnabled ? 'text-right' : 'text-left'}`}>
                {sampleText || (rtlEnabled ? 'لا يوجد نص للمعاينة' : 'No text to preview')}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Features List */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CheckCircle className="h-5 w-5 text-green-600" />
            {rtlEnabled ? 'ميزات دعم اللغة العربية' : 'Arabic Support Features'}
          </CardTitle>
          <CardDescription>
            {rtlEnabled 
              ? 'الميزات المتاحة والقادمة لدعم اللغة العربية'
              : 'Available and upcoming Arabic language features'
            }
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-2">
            {features.map((feature, index) => {
              const IconComponent = feature.icon;
              return (
                <div key={index} className="flex items-start gap-3 p-4 border rounded-lg">
                  <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
                    <IconComponent className="h-5 w-5 text-blue-600" />
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="font-semibold">
                        {rtlEnabled ? feature.titleAr : feature.title}
                      </h3>
                      <Badge variant={feature.status === 'Available' ? 'default' : 'secondary'}>
                        {feature.status === 'Available' 
                          ? (rtlEnabled ? 'متاح' : 'Available')
                          : (rtlEnabled ? 'قريباً' : 'Coming Soon')
                        }
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {rtlEnabled ? feature.descriptionAr : feature.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Number Formatting Examples */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-purple-600" />
            {rtlEnabled ? 'تنسيق الأرقام والعملات' : 'Number & Currency Formatting'}
          </CardTitle>
          <CardDescription>
            {rtlEnabled 
              ? 'أمثلة على تنسيق الأرقام والعملات باللغة العربية'
              : 'Examples of Arabic number and currency formatting'
            }
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-2">
              <Label>{rtlEnabled ? 'الأرقام الإنجليزية' : 'English Numbers'}</Label>
              <div className="p-3 bg-muted rounded border">
                <p>1,234.56</p>
                <p>AED 1,500.00</p>
                <p>15/01/2024</p>
              </div>
            </div>
            
            <div className="space-y-2">
              <Label>{rtlEnabled ? 'الأرقام العربية الهندية' : 'Arabic-Indic Numbers'}</Label>
              <div className="p-3 bg-muted rounded border">
                <p>١٬٢٣٤٫٥٦</p>
                <p>١٬٥٠٠٫٠٠ درهم</p>
                <p>١٥/٠١/٢٠٢٤</p>
              </div>
            </div>
            
            <div className="space-y-2">
              <Label>{rtlEnabled ? 'التنسيق المحلي' : 'Localized Format'}</Label>
              <div className="p-3 bg-muted rounded border">
                <p dir="rtl">١٬٢٣٤٫٥٦</p>
                <p dir="rtl">١٬٥٠٠٫٠٠ د.إ</p>
                <p dir="rtl">١٥ يناير ٢٠٢٤</p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Implementation Status */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertCircle className="h-5 w-5 text-orange-600" />
            {rtlEnabled ? 'حالة التنفيذ' : 'Implementation Status'}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            <div className="flex items-center justify-between p-3 bg-green-500/15 border border-green-500/30 rounded-lg text-foreground">
              <span className="flex items-center gap-2">
                <CheckCircle className="h-4 w-4 text-green-600" />
                {rtlEnabled ? 'دعم الخطوط العربية' : 'Arabic Font Support'}
              </span>
              <Badge className="bg-green-100 text-green-800">
                {rtlEnabled ? 'مكتمل' : 'Complete'}
              </Badge>
            </div>
            
            <div className="flex items-center justify-between p-3 bg-green-500/15 border border-green-500/30 rounded-lg text-foreground">
              <span className="flex items-center gap-2">
                <CheckCircle className="h-4 w-4 text-green-600" />
                {rtlEnabled ? 'التخطيط من اليمين إلى اليسار' : 'RTL Layout Support'}
              </span>
              <Badge className="bg-green-100 text-green-800">
                {rtlEnabled ? 'مكتمل' : 'Complete'}
              </Badge>
            </div>
            
            <div className="flex items-center justify-between p-3 bg-yellow-500/15 border border-yellow-500/30 rounded-lg text-foreground">
              <span className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-yellow-600" />
                {rtlEnabled ? 'ترجمة الواجهة الكاملة' : 'Full Interface Translation'}
              </span>
              <Badge className="bg-yellow-100 text-yellow-800">
                {rtlEnabled ? 'قيد التطوير' : 'In Progress'}
              </Badge>
            </div>
            
            <div className="flex items-center justify-between p-3 bg-blue-500/15 border border-blue-500/30 rounded-lg text-foreground">
              <span className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-blue-600" />
                {rtlEnabled ? 'التقارير العربية' : 'Arabic Reports'}
              </span>
              <Badge className="bg-blue-100 text-blue-800">
                {rtlEnabled ? 'مخطط' : 'Planned'}
              </Badge>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}