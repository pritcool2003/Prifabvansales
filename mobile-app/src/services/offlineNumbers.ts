import AsyncStorage from '@react-native-async-storage/async-storage';

const pad = (value: number) => String(value).padStart(5, '0');
const dayKey = (date = new Date()) => date.toISOString().slice(0, 10).replace(/-/g, '');

export async function nextTemporaryDocumentNumber(documentType: string) {
  const key = `offline_number:${documentType}:${dayKey()}`;
  const current = Number(await AsyncStorage.getItem(key) || '0');
  const next = current + 1;
  await AsyncStorage.setItem(key, String(next));
  return `TMP-${documentType}-${dayKey()}-${pad(next)}`;
}
