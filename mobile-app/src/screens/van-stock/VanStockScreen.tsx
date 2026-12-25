import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  ScrollView,
  FlatList,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  StyleSheet,
  RefreshControl,
} from 'react-native';
import { useTheme } from '@react-navigation/native';
import { MaterialIcons } from '@expo/vector-icons';
import { ErrorState, InlineErrorBanner } from '../../components/feedback/ErrorState';
import { fieldDataSource } from '../../services/fieldDataSource';
import { themed, tone } from '../../theme';

const PAGE_SIZE = 60;

interface VanStockItem {
  id: string;
  vanId: string;
  productId: string;
  productName: string;
  quantity: number;
  sku: string;
  warehouseQuantity?: number;
  reorderLevel?: number;
  isLowStock?: boolean;
}

export const VanStockScreen = () => {
  const theme = useTheme();
  const [vanStocks, setVanStocks] = useState<VanStockItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedVan, setSelectedVan] = useState<string>('');
  const [vans, setVans] = useState<Array<{ id: string; name: string }>>([]);
  const [filterLowStock, setFilterLowStock] = useState(false);
  const [screenError, setScreenError] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  useEffect(() => {
    loadVans();
    loadVanStock();
  }, [selectedVan]);

  const loadVans = async () => {
    try {
      setScreenError(null);
      const response = await fieldDataSource.getSession();
      const vansList = response.assignedVan
        ? [{ id: response.assignedVan.id, name: response.assignedVan.plateNumber || response.assignedVan.model || 'Assigned Van' }]
        : [];
      setVans(vansList);
      if (vansList.length > 0 && !selectedVan) {
        setSelectedVan(vansList[0].id);
      }
    } catch (error) {
      console.error('Error loading vans:', error);
      setScreenError('Failed to load vans. Please retry.');
    }
  };

  const loadVanStock = async () => {
    try {
      setLoading(true);
      setScreenError(null);
      const response = await fieldDataSource.getVanStock(selectedVan ? { vanId: selectedVan } : undefined);
      const stocks = response.data || [];
      
      // Process and format stock items
      const processedStocks = stocks.map((item: any) => ({
        id: item.id,
        vanId: item.vanId || selectedVan,
        productId: item.productId,
        productName: item.product?.name || item.productName || 'Unknown',
        quantity: item.quantity || 0,
        sku: item.product?.sku || item.sku || 'N/A',
        warehouseQuantity: item.warehouseQuantity || 0,
        reorderLevel: item.reorderLevel || 10,
        isLowStock: (item.quantity || 0) < (item.reorderLevel || 10),
      }));

      setVanStocks(processedStocks);
    } catch (error) {
      console.error('Error loading van stock:', error);
      setScreenError('Failed to load van stock. Please retry.');
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadVanStock();
    setRefreshing(false);
  };

  const handleAdjustStock = async (item: VanStockItem, _adjustment: number) => {
    Alert.alert(
      'Stock adjustment',
      `${item.productName} is read-only for the executive app. Use load requests, returns, or admin stock operations to change van stock.`
    );
  };

  const handleTransferStock = async (item: VanStockItem) => {
    Alert.alert(
      'Transfer request',
      `${item.productName} transfers should be submitted through the load request workflow so stock movement remains auditable.`
    );
  };

  const filteredStocks = filterLowStock
    ? vanStocks.filter((stock) => stock.isLowStock)
    : vanStocks;
  const visibleStocks = filteredStocks.slice(0, visibleCount);

  const lowStockCount = vanStocks.filter((stock) => stock.isLowStock).length;

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [selectedVan, filterLowStock, vanStocks.length]);

  const onLoadMore = () => {
    if (visibleCount >= filteredStocks.length) return;
    setVisibleCount((count) => Math.min(count + PAGE_SIZE, filteredStocks.length));
  };

  const renderStockItem = useCallback(({ item }: { item: VanStockItem }) => (
    <View
      key={item.id}
      style={[
        styles.stockCard,
        {
          backgroundColor: theme.colors.card,
          borderLeftColor: item.isLowStock
            ? tone.danger
            : theme.colors.primary,
        },
      ]}
    >
      <View style={styles.stockHeader}>
        <View style={styles.productInfo}>
          <Text style={[styles.productName, { color: theme.colors.text }]}>
            {item.productName}
          </Text>
          <Text style={[styles.productSKU, { color: theme.colors.text }]}>
            SKU: {item.sku}
          </Text>
        </View>
        {item.isLowStock && (
          <View style={styles.lowStockBadge}>
            <MaterialIcons name="warning" size={16} color={tone.onAccent} />
            <Text style={styles.badgeText}>Low</Text>
          </View>
        )}
      </View>

      <View style={styles.quantitySection}>
        <View style={styles.quantityBox}>
          <Text style={[styles.quantityLabel, { color: theme.colors.text }]}>
            Current Stock
          </Text>
          <Text style={[styles.quantityValue, { color: theme.colors.primary }]}>
            {item.quantity}
          </Text>
        </View>

        <View style={styles.quantityBox}>
          <Text style={[styles.quantityLabel, { color: theme.colors.text }]}>
            Reorder Level
          </Text>
          <Text style={[styles.quantityValue, { color: theme.colors.text }]}>
            {item.reorderLevel}
          </Text>
        </View>

        <View style={styles.quantityBox}>
          <Text style={[styles.quantityLabel, { color: theme.colors.text }]}>
            Warehouse
          </Text>
          <Text style={[styles.quantityValue, { color: theme.colors.text }]}>
            {item.warehouseQuantity}
          </Text>
        </View>
      </View>

      <View style={styles.actionButtons}>
        <TouchableOpacity
          style={[
            styles.actionButton,
            { backgroundColor: tone.accentSoft },
          ]}
          onPress={() => handleAdjustStock(item, -1)}
        >
          <MaterialIcons name="remove" size={20} color={theme.colors.primary} />
          <Text style={[styles.buttonText, { color: theme.colors.primary }]}>
            Remove
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.actionButton,
            { backgroundColor: tone.accentSoft },
          ]}
          onPress={() => handleAdjustStock(item, 1)}
        >
          <MaterialIcons name="add" size={20} color={theme.colors.primary} />
          <Text style={[styles.buttonText, { color: theme.colors.primary }]}>
            Add
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.actionButton,
            { backgroundColor: tone.warningSoft },
          ]}
          onPress={() => handleTransferStock(item)}
        >
          <MaterialIcons name="move-up" size={20} color={tone.warning} />
          <Text style={[styles.buttonText, { color: tone.warning }]}>
            Transfer
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  ), [handleAdjustStock, handleTransferStock, theme.colors.card, theme.colors.primary, theme.colors.text]);

  if (loading && vanStocks.length === 0 && screenError) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
        <ErrorState message={screenError} onRetry={loadVanStock} />
      </View>
    );
  }

  if (loading && vanStocks.length === 0) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      {/* Header */}
      <View style={[styles.header, { backgroundColor: tone.header }]}>
        <Text style={[styles.headerTitle, { color: tone.onHeader }]}>
          Van Stock Management
        </Text>
        <Text style={[styles.headerSubtitle, { color: tone.onHeader }]}>
          {filteredStocks.length} items
        </Text>
        {screenError ? <InlineErrorBanner message={screenError} onRetry={loadVanStock} /> : null}
      </View>

      {/* Van Selector */}
      {vans.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.vanSelector}
          contentContainerStyle={styles.vanSelectorContent}
        >
          {vans.map((van) => (
            <TouchableOpacity
              key={van.id}
              style={[
                styles.vanButton,
                {
                  backgroundColor:
                    selectedVan === van.id
                      ? theme.colors.primary
                      : theme.colors.card,
                  borderColor: theme.colors.primary,
                },
              ]}
              onPress={() => setSelectedVan(van.id)}
            >
              <Text
                style={[
                  styles.vanButtonText,
                  {
                    color:
                      selectedVan === van.id
                        ? theme.colors.background
                        : theme.colors.text,
                  },
                ]}
              >
                {van.name}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      {/* Filter & Stats */}
      <View
        style={[
          styles.statsContainer,
          { backgroundColor: theme.colors.card },
        ]}
      >
        <View style={styles.statItem}>
          <MaterialIcons
            name="inventory"
            size={24}
            color={theme.colors.primary}
          />
          <Text style={[styles.statValue, { color: theme.colors.text }]}>
            {vanStocks.length}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Total Items
          </Text>
        </View>

        <View style={styles.statItem}>
          <MaterialIcons
            name="warning"
            size={24}
            color={lowStockCount > 0 ? tone.danger : tone.success}
          />
          <Text style={[styles.statValue, { color: theme.colors.text }]}>
            {lowStockCount}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Low Stock
          </Text>
        </View>

        <TouchableOpacity
          style={[
            styles.filterButton,
            {
              backgroundColor: filterLowStock
                ? theme.colors.primary
                : theme.colors.card,
              borderColor: theme.colors.primary,
            },
          ]}
          onPress={() => setFilterLowStock(!filterLowStock)}
        >
          <MaterialIcons
            name="filter-list"
            size={20}
            color={
              filterLowStock ? theme.colors.background : theme.colors.primary
            }
          />
        </TouchableOpacity>
      </View>

      <FlatList
        data={visibleStocks}
        keyExtractor={(item) => item.id}
        renderItem={renderStockItem}
        getItemLayout={(_, index) => ({ length: 240, offset: 240 * index, index })}
        style={styles.listContainer}
        contentContainerStyle={{ paddingBottom: 20 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        initialNumToRender={10}
        maxToRenderPerBatch={10}
        windowSize={7}
        removeClippedSubviews
        onEndReachedThreshold={0.5}
        onEndReached={onLoadMore}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <MaterialIcons
              name="inbox"
              size={48}
              color={theme.colors.text}
              style={{ opacity: 0.5 }}
            />
            <Text style={[styles.emptyText, { color: theme.colors.text }]}>
              {filterLowStock ? 'No low stock items' : 'No stock items'}
            </Text>
          </View>
        }
      />
    </View>
  );
};

const styles = themed(() => StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: '700',
    marginBottom: 4,
  },
  headerSubtitle: {
    fontSize: 14,
    opacity: 0.8,
  },
  vanSelector: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: tone.raised,
  },
  vanSelectorContent: {
    paddingHorizontal: 8,
    gap: 8,
  },
  vanButton: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1.5,
  },
  vanButtonText: {
    fontSize: 13,
    fontWeight: '600',
  },
  statsContainer: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginHorizontal: 12,
    marginVertical: 8,
    borderRadius: 12,
    alignItems: 'center',
    gap: 12,
  },
  statItem: {
    flex: 1,
    alignItems: 'center',
  },
  statValue: {
    fontSize: 18,
    fontWeight: '700',
    marginTop: 4,
  },
  statLabel: {
    fontSize: 11,
    marginTop: 2,
  },
  filterButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1.5,
  },
  listContainer: {
    paddingHorizontal: 12,
    paddingBottom: 20,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  emptyText: {
    fontSize: 16,
    marginTop: 12,
  },
  stockCard: {
    borderRadius: 12,
    padding: 16,
    marginVertical: 8,
    borderLeftWidth: 4,
  },
  stockHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  productInfo: {
    flex: 1,
  },
  productName: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },
  productSKU: {
    fontSize: 12,
    opacity: 0.7,
  },
  lowStockBadge: {
    backgroundColor: tone.danger,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  badgeText: {
    color: tone.onAccent,
    fontSize: 11,
    fontWeight: '600',
  },
  quantitySection: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  quantityBox: {
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: tone.raised,
    alignItems: 'center',
  },
  quantityLabel: {
    fontSize: 11,
    marginBottom: 4,
  },
  quantityValue: {
    fontSize: 16,
    fontWeight: '700',
  },
  actionButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  actionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 8,
    gap: 6,
  },
  buttonText: {
    fontSize: 12,
    fontWeight: '600',
  },
}));
