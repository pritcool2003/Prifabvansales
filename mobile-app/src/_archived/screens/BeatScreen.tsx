/**
 * @deprecated ARCHIVED 2026-08-03 (RC1 Phase 1)
 * Proven unused: zero imports, not in AppNavigator.
 * Active beat UX: BeatPlanScreen → RouteScreen.
 */
import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { apiClient } from '../../services/api';
import { Ionicons } from '@expo/vector-icons';
import { ErrorState } from '../../components/feedback/ErrorState';

const BeatScreen = () => {
    const navigation = useNavigation<any>();
    const [loading, setLoading] = useState(true);
    const [plan, setPlan] = useState<any[]>([]);
    const [screenError, setScreenError] = useState<string | null>(null);

    useEffect(() => {
        fetchBeatPlan();
    }, []);

    const fetchBeatPlan = async () => {
        try {
            setScreenError(null);
            const response = await apiClient.getTodayRoutePlans();
            const beats = (response?.data || response || []) as any[];
            setPlan(beats);
        } catch (error) {
            console.error(error);
            setScreenError('Failed to load beat plan.');
            Alert.alert('Error', 'Failed to load beat plan');
        } finally {
            setLoading(false);
        }
    };

    const mapBeatItem = (raw: any, beatId: string, beatName: string, index: number) => ({
        id: raw.id || `${beatId}-${raw.customer_id || index}`,
        sequence: raw.visit_order || raw.sequence || index + 1,
        status: raw.visitStatus || raw.status || 'PENDING',
        isMandatory: false,
        customer: {
            id: raw.customer_id || '',
            name: raw.customer_name || 'Unknown Customer',
            address: raw.address || 'Address unavailable',
            email: '',
            phone: '',
            city: '',
            status: 'active',
            credit_limit: 0,
            current_balance: 0,
        },
        beatName,
    });

    const beatItems = plan.flatMap((beat, index) => {
        const beatId = beat.id || `beat-${index}`;
        const beatName = beat.plan_name || beat.name || `Beat ${index + 1}`;
        const stops = Array.isArray(beat.customer_stops) ? beat.customer_stops : [];
        return stops.map((stop: any, stopIndex: number) =>
            mapBeatItem(stop, beatId, beatName, stopIndex)
        );
    });

    const renderItem = ({ item }: { item: any }) => (
        <TouchableOpacity
            style={[styles.card, item.status === 'VISITED' && styles.visitedCard]}
            onPress={() => navigation.navigate('CustomerDetail', { customer: item.customer })}
        >
            <View style={styles.row}>
                <View style={styles.sequenceBadge}>
                    <Text style={styles.sequenceText}>{item.sequence}</Text>
                </View>
                <View style={styles.info}>
                    <Text style={styles.customerName}>{item.customer.name}</Text>
                    <Text style={styles.address}>{item.customer.address}</Text>
                    <Text style={styles.beatName}>{item.beatName}</Text>
                </View>
                {item.isMandatory && (
                    <View style={styles.mandatoryBadge}>
                        <Ionicons name="alert-circle" size={16} color="#d32f2f" />
                    </View>
                )}
            </View>
            <View style={styles.statusRow}>
                <Text style={[styles.statusText, { color: item.status === 'VISITED' ? 'green' : 'orange' }]}>
                    {item.status}
                </Text>
            </View>
        </TouchableOpacity>
    );

    if (loading && screenError) {
        return <ErrorState message={screenError} onRetry={fetchBeatPlan} />;
    }
    if (loading) return <ActivityIndicator style={styles.center} />;

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.title}>Today&apos;s Beat</Text>
                <Text style={styles.date}>{new Date().toLocaleDateString()}</Text>
            </View>

            <FlatList
                data={beatItems}
                keyExtractor={item => item.id}
                renderItem={renderItem}
                contentContainerStyle={styles.list}
                ListEmptyComponent={<Text style={styles.emptyText}>No visits scheduled for today.</Text>}
            />
        </View>
    );
};

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#f5f5f5' },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    header: { padding: 20, backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#eee', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    title: { fontSize: 20, fontWeight: 'bold' },
    date: { color: '#666' },
    list: { padding: 16 },
    card: { backgroundColor: '#fff', borderRadius: 12, padding: 16, marginBottom: 12, elevation: 2 },
    visitedCard: { opacity: 0.7, backgroundColor: '#f0f9f0' },
    row: { flexDirection: 'row', alignItems: 'center' },
    sequenceBadge: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#e3f2fd', justifyContent: 'center', alignItems: 'center', marginRight: 12 },
    sequenceText: { color: '#1976d2', fontWeight: 'bold' },
    info: { flex: 1 },
    customerName: { fontSize: 16, fontWeight: 'bold', color: '#333' },
    address: { fontSize: 12, color: '#666' },
    beatName: { fontSize: 11, color: '#6B7280', marginTop: 2 },
    mandatoryBadge: { marginLeft: 8 },
    statusRow: { marginTop: 8, borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 8 },
    statusText: { fontSize: 12, fontWeight: 'bold', textTransform: 'uppercase' },
    emptyText: { textAlign: 'center', marginTop: 50, color: '#999' }
});

export default BeatScreen;
