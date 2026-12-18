import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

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
        <Ionicons name="storefront" size={48} color="white" />
      </View>
      <View style={styles.textContainer}>
        <Text style={styles.appName}>Vansales</Text>
        <Text style={styles.tagline}>Executive App</Text>
      </View>
      <ActivityIndicator size="large" color="#3B82F6" style={styles.spinner} />
      {timeoutReached && <Text style={styles.errorText}>Loading taking longer than expected...</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#EFF6FF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  logoBox: {
    width: 80,
    height: 80,
    backgroundColor: '#3B82F6',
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
    color: '#1E40AF',
    marginBottom: 4,
  },
  tagline: {
    fontSize: 16,
    color: '#4B5563',
  },
  spinner: {
    marginTop: 24,
  },
  errorText: {
    fontSize: 12,
    color: '#EF4444',
    marginTop: 16,
  },
});
