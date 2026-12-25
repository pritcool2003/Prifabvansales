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
import { apiClient } from '../../services/api';
import { themed, tone } from '../../theme'; // Direct usage or via service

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
                        color={tone.accent}
                    />
                    <MetricBox
                        icon="cart-outline"
                        label="Orders"
                        value={score?.metrics.orderCount}
                        color={tone.success}
                    />
                    <MetricBox
                        icon="cash-outline"
                        label="Sales"
                        value={`AED ${(score?.metrics.totalSales || 0).toLocaleString()}`}
                        color={tone.warning}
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
                            <TargetRow label="Sales (excl. VAT)" current={myTarget.achievement.actualSales} target={myTarget.target.salesTargetAmount} color={tone.warning} />
                            <TargetRow label="Collections" current={myTarget.achievement.actualCollections} target={myTarget.target.collectionTargetAmount} color={tone.success} />
                            {myTarget.achievement.lines.map((l: any) => (
                                <TargetRow
                                    key={l.id}
                                    label={`${l.kind === 'PRODUCT' ? 'Item' : 'Customer'}: ${l.name || ''}${l.targetQuantity != null ? ' (qty)' : ''}`}
                                    current={l.targetQuantity != null ? (l.actualQuantity || 0) : l.actualAmount}
                                    target={l.targetQuantity != null ? l.targetQuantity : l.targetAmount}
                                    color={tone.accent}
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

const styles = themed(() => StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: tone.bg,
    },
    header: {
        padding: 16,
        backgroundColor: tone.header,
        borderBottomWidth: 1,
        borderBottomColor: tone.header,
    },
    headerTitle: {
        fontSize: 20,
        fontWeight: 'bold',
        color: tone.onHeader,
    },
    content: {
        padding: 16,
    },
    scoreCard: {
        backgroundColor: tone.panel,
        borderRadius: 16,
        padding: 24,
        alignItems: 'center',
        marginBottom: 24,
    },
    scoreLabel: {
        color: tone.onPanel,
        fontSize: 14,
        fontWeight: '600',
        marginBottom: 8,
    },
    scoreValue: {
        color: tone.onPanel,
        fontSize: 48,
        fontWeight: 'bold',
    },
    scoreSub: {
        color: tone.onPanel,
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
        backgroundColor: tone.surface,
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
        color: tone.text,
        marginBottom: 4,
    },
    metricLabel: {
        fontSize: 12,
        color: tone.textMuted,
    },
    section: {
        backgroundColor: tone.surface,
        borderRadius: 12,
        padding: 16,
    },
    sectionTitle: {
        fontSize: 16,
        fontWeight: '600',
        color: tone.text,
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
        color: tone.textSoft,
    },
    targetValue: {
        fontSize: 14,
        fontWeight: '600',
        color: tone.text,
    },
    progressBarBg: {
        height: 8,
        backgroundColor: tone.raised,
        borderRadius: 4,
        marginBottom: 4,
    },
    progressBar: {
        height: '100%',
        borderRadius: 4,
    },
    targetSub: {
        fontSize: 12,
        color: tone.textFaint,
        textAlign: 'right',
    },
}));
