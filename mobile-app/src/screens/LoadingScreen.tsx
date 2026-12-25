import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { themed, tone } from '../theme';

export default function LoadingScreen() {
  console.log('⏳ [LOADING] LoadingScreen rendering');
  const [timeoutReached, setTimeoutReached] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      console.log('⏳ [LOADING] Timeout reached - this should not happen');
      setTimeoutReached(true);
    }, 5000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <View style={styles.container}>
      <View style={styles.logoBox}>
        <Ionicons name="storefront" size={48} color={tone.onAccent} />
      </View>
      <View style={styles.textContainer}>
        <Text style={styles.appName}>Vansales</Text>
        <Text style={styles.tagline}>Executive App</Text>
      </View>
      <ActivityIndicator size="large" color={tone.accent} style={styles.spinner} />
      {timeoutReached && <Text style={styles.errorText}>Loading taking longer than expected...</Text>}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: tone.accentSoft,
    justifyContent: 'center',
    alignItems: 'center',
  },
  logoBox: {
    width: 80,
    height: 80,
    backgroundColor: tone.accent,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  textContainer: {
    alignItems: 'center',
    marginBottom: 32,
  },
  appName: {
    fontSize: 28,
    fontWeight: 'bold',
    color: tone.accent,
    marginBottom: 4,
  },
  tagline: {
    fontSize: 16,
    color: tone.textMuted,
  },
  spinner: {
    marginTop: 24,
  },
  errorText: {
    fontSize: 12,
    color: tone.danger,
    marginTop: 16,
  },
}));
