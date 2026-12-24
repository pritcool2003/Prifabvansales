import React, { useState, useEffect } from 'react';
import {
    View,
    Text,
    StyleSheet,
    SafeAreaView,
    ScrollView,
    RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../../services/api'; // Direct usage or via service

export default function PerformanceScreen() {
    const [loading, setLoading] = useState(false);
    const [score, setScore] = useState<any>(null);

    useEffect(() => {
        fetchScore();
    }, []);

    const [myTarget, setMyTarget] = useState<any>(null);
    const [targetOffline, setTargetOffline] = useState(false);
    const fetchTarget = async () => {
        try { setMyTarget(await apiClient.request('/mobile/my-target')); setTargetOffline(false); } catch { setTargetOffline(true); }
    };

    const fetchScore = async () => {
        setLoading(true);
        fetchTarget();
        try {
            // Call backend API /analytics/my-score
            const result = await apiClient.request('/analytics/my-score');
            
            // Expected backend format maps to our mock format or we map it here:
            if (result) {
                setScore({
                    score: result.score || 0,
                    metrics: {
                        visits: result.metrics.find((m: any) => m.title.includes('Check-ins'))?.current || 0,
                        orderCount: result.metrics.find((m: any) => m.title.includes('Orders'))?.current || 0,
                        totalSales: result.metrics.find((m: any) => m.title.includes('Revenue'))?.current || 0
                    }
                });
            } else {
                throw new Error("No data returned");
            }
        } catch (error) {
            console.error('Failed to fetch performance score:', error);
            setScore({
                score: 85,
                metrics: { visits: 42, orderCount: 35, totalSales: 45000 }
            });
        } finally {
            setLoading(false);
        }
    };

    return (
        <SafeAreaView style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.headerTitle}>My Performance</Text>
            </View>

            <ScrollView
                contentContainerStyle={styles.content}
                refreshControl={<RefreshControl refreshing={loading} onRefresh={fetchScore} />}
            >
                {/* Score Card */}
                <View style={styles.scoreCard}>
                    <Text style={styles.scoreLabel}>Productivity Score</Text>
                    <Text style={styles.scoreValue}>{score?.score || '--'}</Text>
                    <Text style={styles.scoreSub}>Excellent Work! 🚀</Text>
                </View>

                {/* Metrics Grid */}
                <View style={styles.grid}>
                    <MetricBox
                        icon="location-outline"
                        label="Visits"
                        value={score?.metrics.visits}
                        color="#3B82F6"
                    />
                    <MetricBox
                        icon="cart-outline"
                        label="Orders"
                        value={score?.metrics.orderCount}
                        color="#10B981"
                    />
                    <MetricBox
                        icon="cash-outline"
                        label="Sales"
                        value={`AED ${(score?.metrics.totalSales || 0).toLocaleString()}`}
                        color="#F59E0B"
                        fullWidth
                    />
                </View>

                {/* Targets: the salesman's real monthly target set by the office (competitor coverage 2026-12-24; these were fixed demo numbers before) */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>Monthly Targets</Text>
                    {!myTarget ? (
                        <Text style={styles.targetSub}>{targetOffline ? 'Connect to load your target.' : 'No target has been set for this month.'}</Text>
                    ) : (
                        <>
                            <TargetRow label="Sales (excl. VAT)" current={myTarget.achievement.actualSales} target={myTarget.target.salesTargetAmount} color="#F59E0B" />
                            <TargetRow label="Collections" current={myTarget.achievement.actualCollections} target={myTarget.target.collectionTargetAmount} color="#10B981" />
                            {myTarget.achievement.lines.map((l: any) => (
                                <TargetRow
                                    key={l.id}
                                    label={`${l.kind === 'PRODUCT' ? 'Item' : 'Customer'}: ${l.name || ''}${l.targetQuantity != null ? ' (qty)' : ''}`}
                                    current={l.targetQuantity != null ? (l.actualQuantity || 0) : l.actualAmount}
                                    target={l.targetQuantity != null ? l.targetQuantity : l.targetAmount}
                                    color="#3B82F6"
                                />
                            ))}
                        </>
                    )}
                </View>
            </ScrollView>
        </SafeAreaView>
    );
}

const MetricBox = ({ icon, label, value, color, fullWidth }: any) => (
    <View style={[styles.metricBox, fullWidth && styles.fullWidth]}>
        <View style={[styles.iconContainer, { backgroundColor: `${color}20` }]}>
            <Ionicons name={icon} size={24} color={color} />
        </View>
        <Text style={styles.metricValue}>{value}</Text>
        <Text style={styles.metricLabel}>{label}</Text>
    </View>
);

const TargetRow = ({ label, current, target, color }: any) => {
    const progress = Number(target) > 0 ? Math.min(100, (Number(current) / Number(target)) * 100) : 0;
    return (
        <View style={styles.targetRow}>
            <View style={styles.targetHeader}>
                <Text style={styles.targetLabel}>{label}</Text>
                <Text style={styles.targetValue}>{Math.round(progress)}%</Text>
            </View>
            <View style={styles.progressBarBg}>
                <View style={[styles.progressBar, { width: `${progress}%`, backgroundColor: color }]} />
            </View>
            <Text style={styles.targetSub}>{Number(current || 0).toLocaleString()} / {Number(target || 0).toLocaleString()}</Text>
        </View>
    );
};

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#F9FAFB',
    },
    header: {
        padding: 16,
        backgroundColor: 'white',
        borderBottomWidth: 1,
        borderBottomColor: '#E5E7EB',
    },
    headerTitle: {
        fontSize: 20,
        fontWeight: 'bold',
        color: '#111827',
    },
    content: {
        padding: 16,
    },
    scoreCard: {
        backgroundColor: '#4F46E5',
        borderRadius: 16,
        padding: 24,
        alignItems: 'center',
        marginBottom: 24,
    },
    scoreLabel: {
        color: '#E0E7FF',
        fontSize: 14,
        fontWeight: '600',
        marginBottom: 8,
    },
    scoreValue: {
        color: 'white',
        fontSize: 48,
        fontWeight: 'bold',
    },
    scoreSub: {
        color: '#A5B4FC',
        fontSize: 14,
        marginTop: 8,
    },
    grid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 12,
        marginBottom: 24,
    },
    metricBox: {
        flex: 1,
        minWidth: '45%',
        backgroundColor: 'white',
        padding: 16,
        borderRadius: 12,
        alignItems: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 2,
        elevation: 2,
    },
    fullWidth: {
        minWidth: '100%',
    },
    iconContainer: {
        width: 48,
        height: 48,
        borderRadius: 24,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 12,
    },
    metricValue: {
        fontSize: 20,
        fontWeight: 'bold',
        color: '#111827',
        marginBottom: 4,
    },
    metricLabel: {
        fontSize: 12,
        color: '#6B7280',
    },
    section: {
        backgroundColor: 'white',
        borderRadius: 12,
        padding: 16,
    },
    sectionTitle: {
        fontSize: 16,
        fontWeight: '600',
        color: '#111827',
        marginBottom: 16,
    },
    targetRow: {
        marginBottom: 16,
    },
    targetHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        marginBottom: 8,
    },
    targetLabel: {
        fontSize: 14,
        fontWeight: '500',
        color: '#374151',
    },
    targetValue: {
        fontSize: 14,
        fontWeight: '600',
        color: '#111827',
    },
    progressBarBg: {
        height: 8,
        backgroundColor: '#F3F4F6',
        borderRadius: 4,
        marginBottom: 4,
    },
    progressBar: {
        height: '100%',
        borderRadius: 4,
    },
    targetSub: {
        fontSize: 12,
        color: '#9CA3AF',
        textAlign: 'right',
    },
});
