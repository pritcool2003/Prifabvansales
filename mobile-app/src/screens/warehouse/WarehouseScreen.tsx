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
                    <ActivityIndicator size="large" color="#3B82F6" />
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
    selectorContainer: {
        backgroundColor: 'white',
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: '#E5E7EB',
    },
    warehouseTab: {
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderRadius: 20,
        backgroundColor: '#F3F4F6',
        marginRight: 8,
    },
    activeTab: {
        backgroundColor: '#3B82F6',
    },
    warehouseName: {
        fontSize: 14,
        fontWeight: '600',
        color: '#4B5563',
    },
    activeTabText: {
        color: 'white',
    },
    listContent: {
        padding: 16,
    },
    stockItem: {
        backgroundColor: 'white',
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
        color: '#111827',
        marginBottom: 4,
    },
    productSku: {
        fontSize: 12,
        color: '#6B7280',
    },
    stockQtyContainer: {
        alignItems: 'flex-end',
    },
    stockQty: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#10B981',
    },
    stockLabel: {
        fontSize: 10,
        color: '#6B7280',
    },
    center: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: 32,
    },
    emptyText: {
        fontSize: 16,
        color: '#6B7280',
    },
});
