import React, { useState, useEffect } from 'react';
import { 
  View, 
  Text, 
  StyleSheet, 
  FlatList, 
  TouchableOpacity, 
  ActivityIndicator,
  RefreshControl,
  Alert,
} from 'react-native';
import { useTheme } from '@react-navigation/native';
import { MaterialIcons } from '@expo/vector-icons';
import { apiClient } from '../../services/api';
import { themed, tone } from '../../theme';

const PromotionsScreen = () => {
    const theme = useTheme();
    const [promotions, setPromotions] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    useEffect(() => {
        fetchPromotions();
    }, []);

    const fetchPromotions = async () => {
        try {
            setLoading(true);
            const response = await apiClient.request('/promotions');
            const promos = response.data || response || [];
            
            // Filter for active promotions
            const activePromos = promos.filter((p: any) => {
                const now = new Date();
                const startDate = new Date(p.startDate || p.start_date);
                const endDate = new Date(p.endDate || p.end_date);
                return p.isActive !== false && now >= startDate && now <= endDate;
            });
            
            setPromotions(activePromos);
        } catch (error) {
            console.error('Error fetching promotions:', error);
            Alert.alert('Error', 'Failed to load promotions');
        } finally {
            setLoading(false);
        }
    };

    const onRefresh = async () => {
        setRefreshing(true);
        await fetchPromotions();
        setRefreshing(false);
    };

    const renderItem = ({ item }: { item: any }) => (
        <View style={[styles.card, { backgroundColor: theme.colors.card }]}>
            <View style={styles.header}>
                <View style={styles.titleContainer}>
                    <Text style={[styles.title, { color: theme.colors.text }]}>
                        {item.name}
                    </Text>
                    {(item.rule?.discountPercent || item.rule?.discountAmount) && (
                        <View style={[styles.badge, { backgroundColor: theme.colors.primary }]}>
                            <Text style={styles.badgeText}>
                                {item.rule.discountPercent ? `${item.rule.discountPercent}%` : `AED ${item.rule.discountAmount}`}
                            </Text>
                        </View>
                    )}
                </View>
            </View>
            
            <Text style={[styles.description, { color: theme.colors.text }]}>
                {item.description || 'No description'}
            </Text>
            
            <View style={styles.details}>
                {item.rule?.productIds?.length > 0 && (
                    <View style={styles.detailRow}>
                        <MaterialIcons 
                            name="shopping-basket" 
                            size={14} 
                            color={theme.colors.primary} 
                        />
                        <Text style={[styles.detailText, { color: theme.colors.text }]}>
                            {Array.isArray(item.rule.productIds) 
                                ? `${item.rule.productIds.length} products` 
                                : 'All products'}
                        </Text>
                    </View>
                )}
                
                <View style={styles.detailRow}>
                    <MaterialIcons 
                        name="event" 
                        size={14} 
                        color={theme.colors.primary} 
                    />
                    <Text style={[styles.detailText, { color: theme.colors.text }]}>
                        Valid until {new Date(item.endDate || item.end_date).toLocaleDateString()}
                    </Text>
                </View>
            </View>
        </View>
    );

    return (
        <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
            <Text style={[styles.screenTitle, { color: theme.colors.text }]}>
                Active Promotions
            </Text>
            {loading && promotions.length === 0 ? (
                <View style={styles.centerContainer}>
                    <ActivityIndicator size="large" color={theme.colors.primary} />
                </View>
            ) : (
                <FlatList
                    data={promotions}
                    renderItem={renderItem}
                    keyExtractor={(item) => item.id}
                    contentContainerStyle={styles.list}
                    ListEmptyComponent={
                        <View style={styles.emptyContainer}>
                            <MaterialIcons
                                name="local-offer"
                                size={48}
                                color={theme.colors.text}
                                style={{ opacity: 0.5 }}
                            />
                            <Text style={[styles.emptyText, { color: theme.colors.text }]}>
                                No active promotions
                            </Text>
                        </View>
                    }
                    refreshControl={
                        <RefreshControl 
                            refreshing={refreshing} 
                            onRefresh={onRefresh}
                        />
                    }
                />
            )}
        </View>
    );
};

const styles = themed(() => StyleSheet.create({
    container: {
        flex: 1,
        padding: 16,
    },
    centerContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    screenTitle: {
        fontSize: 24,
        fontWeight: 'bold',
        marginBottom: 16,
    },
    list: {
        paddingBottom: 20,
    },
    emptyContainer: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 60,
    },
    emptyText: {
        fontSize: 16,
        marginTop: 12,
    },
    card: {
        borderRadius: 12,
        padding: 16,
        marginBottom: 12,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.1,
        shadowRadius: 4,
        elevation: 3,
    },
    header: {
        marginBottom: 8,
    },
    titleContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    title: {
        fontSize: 18,
        fontWeight: 'bold',
        flex: 1,
    },
    badge: {
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 6,
    },
    badgeText: {
        color: tone.onAccent,
        fontSize: 12,
        fontWeight: '600',
    },
    description: {
        fontSize: 14,
        marginBottom: 12,
        lineHeight: 20,
    },
    details: {
        gap: 8,
    },
    detailRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    detailText: {
        fontSize: 12,
    },
}));

export default PromotionsScreen;
