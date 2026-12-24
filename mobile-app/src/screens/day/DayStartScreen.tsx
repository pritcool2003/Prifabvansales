import React, { useState } from 'react'; import { t } from '../../i18n';
import {
  View, Text, StyleSheet, TouchableOpacity, SafeAreaView,
  ScrollView, TextInput, Alert, ActivityIndicator, KeyboardAvoidingView, Platform
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { shiftsAPI } from '../../services/api';
import { setWorkingDay } from '../../services/workingDay';

export default function DayStartScreen() {
  const navigation = useNavigation();
  const [vanId, setVanId] = useState('');
  const [odometer, setOdometer] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [stockVerified, setStockVerified] = useState(false);

  const handleStartDay = async () => {
    if (!odometer) {
      Alert.alert('Error', 'Please enter opening odometer reading');
      return;
    }
    if (!stockVerified) {
      Alert.alert('Error', 'You must verify and acknowledge van stock');
      return;
    }

    try {
      setLoading(true);
      await shiftsAPI.start({
        vanId: vanId || undefined,
        startOdometer: parseInt(odometer, 10),
        notes
      });
      await setWorkingDay(true);

      Alert.alert('Success', 'Day started. Location tracking is on until you end the day.', [
        { text: 'OK', onPress: () => navigation.goBack() }
      ]);
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to start day');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={28} color="#3B82F6" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('day.start')}</Text>
        <View style={{ width: 40 }} />
      </View>

      <KeyboardAvoidingView 
        style={{ flex: 1 }} 
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView style={styles.content}>
          <View style={styles.card}>
            <View style={styles.iconContainer}>
              <Ionicons name="speedometer-outline" size={32} color="#3B82F6" />
            </View>
            <Text style={styles.cardTitle}>{t('day.vehicle')}</Text>
            
            <Text style={styles.label}>{t('day.openOdo')}</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. 45200"
              keyboardType="numeric"
              value={odometer}
              onChangeText={setOdometer}
            />

            <Text style={styles.label}>{t('day.plate')}</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. DXB-12345"
              value={vanId}
              onChangeText={setVanId}
            />
          </View>

          <View style={styles.card}>
            <View style={styles.iconContainer}>
              <Ionicons name="cube-outline" size={32} color="#3B82F6" />
            </View>
            <Text style={styles.cardTitle}>{t('day.stockCheck')}</Text>
            <Text style={styles.description}>
              Please verify that all stock assigned to your vehicle matches the physical inventory before starting your route.
            </Text>
            
            <TouchableOpacity 
              style={[styles.checkboxContainer, stockVerified && styles.checkboxActive]}
              onPress={() => setStockVerified(!stockVerified)}
            >
              <Ionicons 
                name={stockVerified ? "checkbox" : "square-outline"} 
                size={24} 
                color={stockVerified ? "#10B981" : "#9CA3AF"} 
              />
              <Text style={styles.checkboxText}>
                I acknowledge that van stock is verified.
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.card}>
            <Text style={styles.label}>{t('day.notes')}</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              placeholder={t('day.notesPh')}
              multiline
              numberOfLines={3}
              value={notes}
              onChangeText={setNotes}
            />
          </View>

          <TouchableOpacity 
            style={[styles.submitButton, (!odometer || !stockVerified) && styles.submitButtonDisabled]} 
            onPress={handleStartDay}
            disabled={loading || !odometer || !stockVerified}
          >
            {loading ? (
              <ActivityIndicator color="white" />
            ) : (
              <Text style={styles.submitButtonText}>{t('day.confirmStart')}</Text>
            )}
          </TouchableOpacity>
          <View style={{ height: 40 }} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F3F4F6' },
  header: { 
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', 
    padding: 16, backgroundColor: 'white', borderBottomWidth: 1, borderBottomColor: '#E5E7EB' 
  },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#111827' },
  content: { padding: 16 },
  card: {
    backgroundColor: 'white',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 2,
  },
  iconContainer: {
    width: 48, height: 48, borderRadius: 24, backgroundColor: '#EFF6FF',
    alignItems: 'center', justifyContent: 'center', marginBottom: 12
  },
  cardTitle: { fontSize: 18, fontWeight: '600', color: '#1F2937', marginBottom: 16 },
  description: { fontSize: 14, color: '#6B7280', marginBottom: 16, lineHeight: 20 },
  label: { fontSize: 14, fontWeight: '500', color: '#4B5563', marginBottom: 8 },
  input: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
    marginBottom: 16,
    color: '#111827'
  },
  textArea: { height: 80, textAlignVertical: 'top' },
  checkboxContainer: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#F9FAFB',
    padding: 12, borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB'
  },
  checkboxActive: { borderColor: '#10B981', backgroundColor: '#ECFDF5' },
  checkboxText: { marginLeft: 12, fontSize: 14, color: '#374151', flex: 1 },
  submitButton: {
    backgroundColor: '#3B82F6',
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  submitButtonDisabled: { backgroundColor: '#9CA3AF' },
  submitButtonText: { color: 'white', fontSize: 16, fontWeight: '700' }
});
