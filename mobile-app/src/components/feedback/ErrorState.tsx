import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { themed, tone } from '../../theme';

interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
}: ErrorStateProps) {
  return (
    <View style={styles.container}>
      <Ionicons name="alert-circle-outline" size={30} color={tone.danger} />
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.message}>{message}</Text>
      {onRetry ? (
        <TouchableOpacity style={styles.retryBtn} onPress={onRetry}>
          <Text style={styles.retryText}>Retry</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

interface InlineErrorBannerProps {
  message: string;
  onRetry?: () => void;
}

export function InlineErrorBanner({ message, onRetry }: InlineErrorBannerProps) {
  return (
    <View style={styles.inlineWrap}>
      <Text style={styles.inlineText}>{message}</Text>
      {onRetry ? (
        <TouchableOpacity onPress={onRetry}>
          <Text style={styles.inlineRetry}>Retry</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
    gap: 8,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: tone.text,
  },
  message: {
    fontSize: 14,
    color: tone.textMuted,
    textAlign: 'center',
  },
  retryBtn: {
    marginTop: 8,
    backgroundColor: tone.accent,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  retryText: {
    color: tone.onAccent,
    fontWeight: '700',
    fontSize: 13,
  },
  inlineWrap: {
    backgroundColor: tone.dangerSoft,
    borderColor: tone.dangerBorder,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  inlineText: {
    flex: 1,
    color: tone.danger,
    fontSize: 12,
    fontWeight: '500',
  },
  inlineRetry: {
    color: tone.accent,
    fontSize: 12,
    fontWeight: '700',
  },
}));
