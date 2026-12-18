import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, Alert, ActivityIndicator } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { api } from '../../services/api';

const LoadPlanningScreen = () => {
    const navigation = useNavigation();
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
            setItems(data.load.items);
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

    if (loading) return <ActivityIndicator style={styles.center} />;

    const currentWeight = items.reduce((sum, item) => sum + (item.weight / item.quantity * item.quantity), 0);
    const capacityKg = Number(suggestion?.vanCapacity?.kg || 1000);
    const percentFull = Math.min(100, (currentWeight / capacityKg) * 100);

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.title}>Load Planning</Text>
                <View style={styles.capacityBar}>
                    <View style={[styles.fill, { width: `${percentFull}%`, backgroundColor: percentFull > 100 ? 'red' : 'green' }]} />
                </View>
                <Text style={styles.capacityText}>{currentWeight.toFixed(1)} / {capacityKg} kg</Text>
            </View>

            <FlatList
                data={items}
                keyExtractor={item => item.productId}
                renderItem={({ item }) => (
                    <View style={styles.item}>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.itemName}>{item.productName}</Text>
                            <Text style={styles.itemMeta}>Weight: {(item.weight / item.quantity * item.quantity).toFixed(1)} kg</Text>
                        </View>
                        <View style={styles.controls}>
                            <TouchableOpacity onPress={() => updateQuantity(item.productId, -1)} style={styles.btn}><Text>-</Text></TouchableOpacity>
                            <Text style={styles.qty}>{item.quantity}</Text>
                            <TouchableOpacity onPress={() => updateQuantity(item.productId, 1)} style={styles.btn}><Text>+</Text></TouchableOpacity>
                        </View>
                    </View>
                )}
            />

            <TouchableOpacity style={styles.submitBtn} onPress={submitRequest}>
                <Text style={styles.submitText}>Submit Request</Text>
            </TouchableOpacity>
        </View>
    );
};

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#f5f5f5' },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    header: { padding: 20, backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#eee' },
    title: { fontSize: 20, fontWeight: 'bold', marginBottom: 10 },
    capacityBar: { height: 10, backgroundColor: '#eee', borderRadius: 5, overflow: 'hidden' },
    fill: { height: '100%' },
    capacityText: { textAlign: 'right', marginTop: 5, color: '#666' },
    item: { padding: 15, backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#eee', flexDirection: 'row', alignItems: 'center' },
    itemName: { fontSize: 16, fontWeight: 'bold' },
    itemMeta: { color: '#666', fontSize: 12 },
    controls: { flexDirection: 'row', alignItems: 'center' },
    btn: { width: 30, height: 30, backgroundColor: '#eee', justifyContent: 'center', alignItems: 'center', borderRadius: 15 },
    qty: { marginHorizontal: 10, fontSize: 16, fontWeight: 'bold', width: 30, textAlign: 'center' },
    submitBtn: { margin: 20, backgroundColor: '#1976d2', padding: 15, borderRadius: 8, alignItems: 'center' },
    submitText: { color: '#fff', fontWeight: 'bold', fontSize: 16 }
});

export default LoadPlanningScreen;
