import React, { useEffect, useState } from 'react'; import { t } from '../../i18n';
import {
  View, Text, StyleSheet, TouchableOpacity, SafeAreaView,
  ScrollView, TextInput, Alert, ActivityIndicator, KeyboardAvoidingView, Platform
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { apiClient, shiftsAPI } from '../../services/api';
import { setWorkingDay } from '../../services/workingDay';
import { themed, tone } from '../../theme';

export default function DayStartScreen() {
  const navigation = useNavigation();
  const [vanId, setVanId] = useState('');
  const [vanPlate, setVanPlate] = useState('');
  const [odometer, setOdometer] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [stockVerified, setStockVerified] = useState(false);

  useEffect(() => {
    apiClient.request('/mobile/session')
      .then((res: any) => {
        const van = res?.assignedVan || res?.data?.assignedVan;
        if (van?.id) {
          setVanId(String(van.id));
          setVanPlate(String(van.vehicleNumber || van.plateNumber || van.name || van.id));
        }
      })
      .catch(() => undefined);
  }, []);

  const handleStartDay = async () => {
    const parsedOdo = parseInt(odometer, 10);
    if (!odometer || !Number.isFinite(parsedOdo) || parsedOdo < 0) {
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
        startOdometer: parsedOdo,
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
          <Ionicons name="chevron-back" size={28} color={tone.onHeader} />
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
              <Ionicons name="speedometer-outline" size={32} color={tone.accent} />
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
              value={vanPlate}
              editable={false}
            />
          </View>

          <View style={styles.card}>
            <View style={styles.iconContainer}>
              <Ionicons name="cube-outline" size={32} color={tone.accent} />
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
                color={stockVerified ? tone.success : tone.textFaint} 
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
              <ActivityIndicator color={tone.onAccent} />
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

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.raised },
  header: { 
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', 
    padding: 16, backgroundColor: tone.header, borderBottomWidth: 1, borderBottomColor: tone.header 
  },
  headerTitle: { fontSize: 18, fontWeight: '700', color: tone.onHeader },
  content: { padding: 16 },
  card: {
    backgroundColor: tone.surface,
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
    width: 48, height: 48, borderRadius: 24, backgroundColor: tone.accentSoft,
    alignItems: 'center', justifyContent: 'center', marginBottom: 12
  },
  cardTitle: { fontSize: 18, fontWeight: '600', color: tone.text, marginBottom: 16 },
  description: { fontSize: 14, color: tone.textMuted, marginBottom: 16, lineHeight: 20 },
  label: { fontSize: 14, fontWeight: '500', color: tone.textMuted, marginBottom: 8 },
  input: {
    backgroundColor: tone.bg,
    borderWidth: 1,
    borderColor: tone.borderStrong,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
    marginBottom: 16,
    color: tone.text
  },
  textArea: { height: 80, textAlignVertical: 'top' },
  checkboxContainer: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: tone.bg,
    padding: 12, borderRadius: 8, borderWidth: 1, borderColor: tone.border
  },
  checkboxActive: { borderColor: tone.success, backgroundColor: tone.successSoft },
  checkboxText: { marginLeft: 12, fontSize: 14, color: tone.textSoft, flex: 1 },
  submitButton: {
    backgroundColor: tone.accent,
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  submitButtonDisabled: { backgroundColor: tone.neutral },
  submitButtonText: { color: tone.onAccent, fontSize: 16, fontWeight: '700' }
}));
