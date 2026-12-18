// Theme management utility
export interface ThemeConfig {
  mode: 'light' | 'dark' | 'system';
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  borderRadius: 'none' | 'sm' | 'md' | 'lg' | 'xl';
  fontFamily: 'inter' | 'roboto' | 'poppins' | 'system';
  compactMode: boolean;
}

export const defaultTheme: ThemeConfig = {
  mode: 'light',
  primaryColor: '#3B82F6',
  secondaryColor: '#10B981',
  accentColor: '#F59E0B',
  borderRadius: 'md',
  fontFamily: 'inter',
  compactMode: false
};

class ThemeManager {
  private theme: ThemeConfig = defaultTheme;
  private listeners: ((theme: ThemeConfig) => void)[] = [];

  constructor() {
    if (typeof window !== 'undefined') {
      this.loadTheme();
      this.applyTheme();
    }
  }

  private loadTheme() {
    try {
      const saved = localStorage.getItem('theme-config');
      if (saved) {
        this.theme = { ...defaultTheme, ...JSON.parse(saved) };
      }
    } catch (error) {
      console.error('Error loading theme:', error);
    }
  }

  private saveTheme() {
    try {
      localStorage.setItem('theme-config', JSON.stringify(this.theme));
    } catch (error) {
      console.error('Error saving theme:', error);
    }
  }

  private applyTheme() {
    if (typeof window === 'undefined') return;

    const root = document.documentElement;
    
    // Apply color scheme
    if (this.theme.mode === 'dark') {
      root.classList.add('dark');
    } else if (this.theme.mode === 'light') {
      root.classList.remove('dark');
    } else {
      // System preference
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      if (prefersDark) {
        root.classList.add('dark');
      } else {
        root.classList.remove('dark');
      }
    }

    // Apply custom colors
    root.style.setProperty('--primary-color', this.theme.primaryColor);
    root.style.setProperty('--secondary-color', this.theme.secondaryColor);
    root.style.setProperty('--accent-color', this.theme.accentColor);

    // Apply border radius
    const radiusMap = {
      none: '0px',
      sm: '0.125rem',
      md: '0.375rem',
      lg: '0.5rem',
      xl: '0.75rem'
    };
    root.style.setProperty('--radius', radiusMap[this.theme.borderRadius]);

    // Apply font family
    const fontMap = {
      inter: 'Inter, sans-serif',
      roboto: 'Roboto, sans-serif',
      poppins: 'Poppins, sans-serif',
      system: 'system-ui, sans-serif'
    };
    root.style.setProperty('--font-family', fontMap[this.theme.fontFamily]);

    // Apply compact mode
    if (this.theme.compactMode) {
      root.classList.add('compact-mode');
    } else {
      root.classList.remove('compact-mode');
    }
  }

  getTheme(): ThemeConfig {
    return { ...this.theme };
  }

  updateTheme(updates: Partial<ThemeConfig>) {
    this.theme = { ...this.theme, ...updates };
    this.saveTheme();
    this.applyTheme();
    this.notifyListeners();
  }

  setMode(mode: 'light' | 'dark' | 'system') {
    this.updateTheme({ mode });
  }

  setPrimaryColor(color: string) {
    this.updateTheme({ primaryColor: color });
  }

  setSecondaryColor(color: string) {
    this.updateTheme({ secondaryColor: color });
  }

  setAccentColor(color: string) {
    this.updateTheme({ accentColor: color });
  }

  setBorderRadius(radius: ThemeConfig['borderRadius']) {
    this.updateTheme({ borderRadius: radius });
  }

  setFontFamily(font: ThemeConfig['fontFamily']) {
    this.updateTheme({ fontFamily: font });
  }

  setCompactMode(compact: boolean) {
    this.updateTheme({ compactMode: compact });
  }

  subscribe(listener: (theme: ThemeConfig) => void) {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  private notifyListeners() {
    this.listeners.forEach(listener => listener(this.theme));
  }

  // Preset themes
  applyPreset(preset: 'default' | 'dark' | 'blue' | 'green' | 'purple') {
    const presets = {
      default: {
        mode: 'light' as const,
        primaryColor: '#3B82F6',
        secondaryColor: '#10B981',
        accentColor: '#F59E0B'
      },
      dark: {
        mode: 'dark' as const,
        primaryColor: '#60A5FA',
        secondaryColor: '#34D399',
        accentColor: '#FBBF24'
      },
      blue: {
        mode: 'light' as const,
        primaryColor: '#2563EB',
        secondaryColor: '#0EA5E9',
        accentColor: '#8B5CF6'
      },
      green: {
        mode: 'light' as const,
        primaryColor: '#059669',
        secondaryColor: '#10B981',
        accentColor: '#F59E0B'
      },
      purple: {
        mode: 'light' as const,
        primaryColor: '#7C3AED',
        secondaryColor: '#8B5CF6',
        accentColor: '#EC4899'
      }
    };

    this.updateTheme(presets[preset]);
  }
}

export const themeManager = new ThemeManager();

// React hook for theme management
export function useTheme() {
  if (typeof window === 'undefined') {
    return {
      theme: defaultTheme,
      updateTheme: () => {},
      setMode: () => {},
      setPrimaryColor: () => {},
      setSecondaryColor: () => {},
      setAccentColor: () => {},
      setBorderRadius: () => {},
      setFontFamily: () => {},
      setCompactMode: () => {},
      applyPreset: () => {}
    };
  }

  return {
    theme: themeManager.getTheme(),
    updateTheme: (updates: Partial<ThemeConfig>) => themeManager.updateTheme(updates),
    setMode: (mode: 'light' | 'dark' | 'system') => themeManager.setMode(mode),
    setPrimaryColor: (color: string) => themeManager.setPrimaryColor(color),
    setSecondaryColor: (color: string) => themeManager.setSecondaryColor(color),
    setAccentColor: (color: string) => themeManager.setAccentColor(color),
    setBorderRadius: (radius: ThemeConfig['borderRadius']) => themeManager.setBorderRadius(radius),
    setFontFamily: (font: ThemeConfig['fontFamily']) => themeManager.setFontFamily(font),
    setCompactMode: (compact: boolean) => themeManager.setCompactMode(compact),
    applyPreset: (preset: 'default' | 'dark' | 'blue' | 'green' | 'purple') => themeManager.applyPreset(preset)
  };
}