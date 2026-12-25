import React, { useState, useEffect } from 'react';
import {
    View,
    Text,
    StyleSheet,
    SafeAreaView,
    FlatList,
    TouchableOpacity,
    ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { warehouseAPI } from '../../services/api';
import { themed, tone } from '../../theme';

export default function WarehouseScreen() {
    const [warehouses, setWarehouses] = useState<any[]>([]);
    const [selectedWarehouse, setSelectedWarehouse] = useState<string | null>(null);
    const [stock, setStock] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        fetchWarehouses();
    }, []);

    useEffect(() => {
        if (selectedWarehouse) {
            fetchStock(selectedWarehouse);
        }
    }, [selectedWarehouse]);

    const fetchWarehouses = async () => {
        try {
            const data = await warehouseAPI.getAll();
            setWarehouses(data);
            if (data.length > 0) {
                setSelectedWarehouse(data[0].id);
            }
        } catch (error) {
            console.error(error);
        }
    };

    const fetchStock = async (id: string) => {
        setLoading(true);
        try {
            const data = await warehouseAPI.getStock(id);
            setStock(data);
        } catch (error) {
            console.error(error);
        } finally {
            setLoading(false);
        }
    };

    const renderStockItem = ({ item }: any) => (
        <View style={styles.stockItem}>
            <View style={styles.stockInfo}>
                <Text style={styles.productName}>{item.product.name}</Text>
                <Text style={styles.productSku}>{item.product.sku || 'No SKU'}</Text>
            </View>
            <View style={styles.stockQtyContainer}>
                <Text style={styles.stockQty}>{item.quantity}</Text>
                <Text style={styles.stockLabel}>Available</Text>
            </View>
        </View>
    );

    return (
        <SafeAreaView style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.headerTitle}>Warehouse Stock</Text>
            </View>

            {/* Warehouse Selector */}
            <View style={styles.selectorContainer}>
                <FlatList
                    horizontal
                    data={warehouses}
                    showsHorizontalScrollIndicator={false}
                    keyExtractor={(item) => item.id}
                    renderItem={({ item }) => (
                        <TouchableOpacity
                            style={[
                                styles.warehouseTab,
                                selectedWarehouse === item.id && styles.activeTab,
                            ]}
                            onPress={() => setSelectedWarehouse(item.id)}
                        >
                            <Text
                                style={[
                                    styles.warehouseName,
                                    selectedWarehouse === item.id && styles.activeTabText,
                                ]}
                            >
                                {item.name}
                            </Text>
                        </TouchableOpacity>
                    )}
                    contentContainerStyle={{ paddingHorizontal: 16 }}
                />
            </View>

            {/* Stock List */}
            {loading ? (
                <View style={styles.center}>
                    <ActivityIndicator size="large" color={tone.accent} />
                </View>
            ) : (
                <FlatList
                    data={stock}
                    renderItem={renderStockItem}
                    keyExtractor={(item) => item.id}
                    contentContainerStyle={styles.listContent}
                    ListEmptyComponent={
                        <View style={styles.center}>
                            <Text style={styles.emptyText}>No stock items found</Text>
                        </View>
                    }
                />
            )}
        </SafeAreaView>
    );
}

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
    selectorContainer: {
        backgroundColor: tone.surface,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: tone.border,
    },
    warehouseTab: {
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderRadius: 20,
        backgroundColor: tone.raised,
        marginRight: 8,
    },
    activeTab: {
        backgroundColor: tone.accent,
    },
    warehouseName: {
        fontSize: 14,
        fontWeight: '600',
        color: tone.textMuted,
    },
    activeTabText: {
        color: tone.onAccent,
    },
    listContent: {
        padding: 16,
    },
    stockItem: {
        backgroundColor: tone.surface,
        borderRadius: 12,
        padding: 16,
        marginBottom: 12,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 2,
        elevation: 2,
    },
    stockInfo: {
        flex: 1,
    },
    productName: {
        fontSize: 16,
        fontWeight: '600',
        color: tone.text,
        marginBottom: 4,
    },
    productSku: {
        fontSize: 12,
        color: tone.textMuted,
    },
    stockQtyContainer: {
        alignItems: 'flex-end',
    },
    stockQty: {
        fontSize: 18,
        fontWeight: 'bold',
        color: tone.success,
    },
    stockLabel: {
        fontSize: 10,
        color: tone.textMuted,
    },
    center: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: 32,
    },
    emptyText: {
        fontSize: 16,
        color: tone.textMuted,
    },
}));
