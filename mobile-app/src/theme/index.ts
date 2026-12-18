export const theme = {
  colors: {
    primary: '#3b82f6',
    secondary: '#22c55e',
    success: '#10b981',
    warning: '#f59e0b',
    error: '#ef4444',
    background: '#F9FAFB',
    card: '#FFFFFF',
    text: '#111827',
    mutedText: '#6B7280',
    border: '#E5E7EB',
  },
} as const;

export type AppTheme = typeof theme;
