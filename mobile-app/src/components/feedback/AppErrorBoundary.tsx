import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { opsService } from '../../services/ops';
import { themed, tone } from '../../theme';

interface State {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends React.Component<React.PropsWithChildren, State> {
  constructor(props: React.PropsWithChildren) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Unexpected render failure',
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    opsService.log.error('AppErrorBoundary caught error', {
      message: error?.message,
    });
    opsService.captureException(error, { componentStack: errorInfo?.componentStack });
    opsService
      .recordCrash({
        category: 'render',
        reason: 'react_error_boundary',
        message: error?.message || 'Unexpected render failure',
        stack: error?.stack,
      })
      .catch(() => undefined);
  }

  handleRetry = () => {
    opsService.crashRecovery.markRecovered().catch(() => undefined);
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.container}>
          <Text style={styles.title}>Something broke on this screen</Text>
          <Text style={styles.message}>{this.state.message}</Text>
          <TouchableOpacity style={styles.button} onPress={this.handleRetry}>
            <Text style={styles.buttonText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      );
    }

    return this.props.children;
  }
}

const styles = themed(() => StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
    backgroundColor: tone.bg,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: tone.text,
    marginBottom: 8,
  },
  message: {
    fontSize: 14,
    color: tone.textMuted,
    textAlign: 'center',
    marginBottom: 16,
  },
  button: {
    backgroundColor: tone.accent,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  buttonText: {
    color: tone.onAccent,
    fontSize: 13,
    fontWeight: '700',
  },
}));
