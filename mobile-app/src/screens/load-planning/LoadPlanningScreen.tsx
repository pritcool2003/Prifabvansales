import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, Alert, ActivityIndicator } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { api } from '../../services/api';
import { themed, tone } from '../../theme';

const LoadPlanningScreen = () => {
    const navigation = useNavigation();
    const add = (useRoute().params as any)?.add; // "Request stock" on a van stock line
    const [loading, setLoading] = useState(true);
    const [suggestion, setSuggestion] = useState<any>(null);
    const [items, setItems] = useState<any[]>([]);

    useEffect(() => {
        fetchSuggestion();
    }, []);

    const fetchSuggestion = async () => {
        try {
            const data = await api.getOptimalLoad();
            setSuggestion(data);
            // weight comes per line; keep it per unit so changing a quantity changes the total
            const lines = data.load.items.map((i: any) => ({ ...i, unitWeight: i.quantity ? Number(i.weight || 0) / i.quantity : 0 }));
            setItems(add && !lines.some((l: any) => l.productId === add.productId) ? [{ ...add, quantity: 1, unitWeight: 0 }, ...lines] : lines);
        } catch (error) {
            Alert.alert('Error', 'Failed to fetch load suggestion');
        } finally {
            setLoading(false);
        }
    };

    const updateQuantity = (id: string, delta: number) => {
        setItems(prev => prev.map(item => {
            if (item.productId === id) {
                return { ...item, quantity: Math.max(0, item.quantity + delta) };
            }
            return item;
        }));
    };

    const submitRequest = async () => {
        try {
            setLoading(true);
            await api.createLoadRequest({
                items: items.filter(i => i.quantity > 0)
            });
            Alert.alert('Success', 'Load request submitted');
            navigation.goBack();
        } catch (error) {
            Alert.alert('Error', 'Failed to submit request');
        } finally {
            setLoading(false);
        }
    };

    if (loading) return <View style={[styles.center, { backgroundColor: tone.bg }]}><ActivityIndicator color={tone.accent} /></View>;

    const currentWeight = items.reduce((sum, item) => sum + item.unitWeight * item.quantity, 0);
    const capacityKg = Number(suggestion?.vanCapacity?.kg || 1000);
    const percentFull = (currentWeight / capacityKg) * 100;

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.title}>Load Planning</Text>
                <View style={styles.capacityBar}>
                    <View style={[styles.fill, { width: `${Math.min(100, percentFull)}%`, backgroundColor: percentFull > 100 ? tone.danger : tone.success }]} />
                </View>
                <Text style={styles.capacityText}>{currentWeight.toFixed(1)} / {capacityKg} kg</Text>
            </View>

            <FlatList
                data={items}
                keyExtractor={item => item.productId}
                ListEmptyComponent={<Text style={styles.empty}>Your pending orders need no stock. Orders waiting for delivery appear here.</Text>}
                renderItem={({ item }) => (
                    <View style={styles.item}>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.itemName}>{item.productName}</Text>
                            <Text style={styles.itemMeta}>Weight: {(item.unitWeight * item.quantity).toFixed(1)} kg</Text>
                        </View>
                        <View style={styles.controls}>
                            <TouchableOpacity onPress={() => updateQuantity(item.productId, -1)} style={styles.btn}><Text style={{ color: tone.textMuted }}>-</Text></TouchableOpacity>
                            <Text style={styles.qty}>{item.quantity}</Text>
                            <TouchableOpacity onPress={() => updateQuantity(item.productId, 1)} style={styles.btn}><Text style={{ color: tone.textMuted }}>+</Text></TouchableOpacity>
                        </View>
                    </View>
                )}
            />

            <TouchableOpacity style={[styles.submitBtn, !items.some(i => i.quantity > 0) && { opacity: 0.5 }]} disabled={!items.some(i => i.quantity > 0)} onPress={submitRequest}>
                <Text style={styles.submitText}>Submit Request</Text>
            </TouchableOpacity>
        </View>
    );
};

const styles = themed(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: tone.bg },
    empty: { color: tone.textMuted, textAlign: 'center', padding: 24, lineHeight: 20 },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    header: { padding: 20, backgroundColor: tone.header, borderBottomWidth: 1, borderColor: tone.border, borderBottomColor: tone.header  },
    title: { fontSize: 20, fontWeight: 'bold', marginBottom: 10, color: tone.onHeader  },
    capacityBar: { height: 10, backgroundColor: tone.headerRaised, borderRadius: 5, overflow: 'hidden' },
    fill: { height: '100%' },
    capacityText: { textAlign: 'right', marginTop: 5, color: tone.headerMuted },
    item: { padding: 15, backgroundColor: tone.surface, borderBottomWidth: 1, borderColor: tone.border, flexDirection: 'row', alignItems: 'center' },
    itemName: { color: tone.text, fontSize: 16, fontWeight: 'bold' },
    itemMeta: { color: tone.textMuted, fontSize: 12 },
    controls: { flexDirection: 'row', alignItems: 'center' },
    btn: { width: 30, height: 30, backgroundColor: tone.raised, justifyContent: 'center', alignItems: 'center', borderRadius: 15 },
    qty: { color: tone.text, marginHorizontal: 10, fontSize: 16, fontWeight: 'bold', width: 30, textAlign: 'center' },
    submitBtn: { margin: 20, backgroundColor: tone.accent, padding: 15, borderRadius: 8, alignItems: 'center' },
    submitText: { color: tone.onAccent, fontWeight: 'bold', fontSize: 16 }
}));

export default LoadPlanningScreen;
