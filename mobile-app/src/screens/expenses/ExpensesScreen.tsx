import React, { useEffect, useState } from 'react';
import {
  View,
  ScrollView,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  StyleSheet,
  RefreshControl,
  Modal,
  TextInput,
} from 'react-native';
import { useTheme } from '@react-navigation/native';
import { MaterialIcons } from '@expo/vector-icons';
import { apiClient } from '../../services/api';
import { themed, tone } from '../../theme';

interface Expense {
  id: string;
  expenseNumber: string;
  category: string;
  description: string;
  amount: number;
  date: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'REIMBURSED';
  vendor?: string;
  receipt?: string;
  notes?: string;
  submittedBy: string;
}

export const ExpensesScreen = () => {
  const theme = useTheme();
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [newExpenseModal, setNewExpenseModal] = useState(false);
  const [newExpense, setNewExpense] = useState({
    category: '',
    description: '',
    amount: '',
    vendor: '',
    notes: '',
  });

  const statuses = ['ALL', 'PENDING', 'APPROVED', 'REJECTED', 'REIMBURSED'];
  const categories = [
    'ALL',
    'FUEL',
    'MAINTENANCE',
    'TOLL',
    'ACCOMMODATION',
    'MEALS',
    'OTHER',
  ];

  const categoryColors: { [key: string]: string } = {
    FUEL: tone.accent,
    MAINTENANCE: tone.warning,
    TOLL: tone.special,
    ACCOMMODATION: tone.rose,
    MEALS: tone.orange,
    OTHER: tone.textMuted,
  };

  useEffect(() => {
    loadExpenses();
  }, [selectedStatus, selectedCategory]);

  const loadExpenses = async () => {
    try {
      setLoading(true);
      let endpoint = '/expenses';

      const params: string[] = [];
      if (selectedStatus !== 'ALL') params.push(`status=${selectedStatus}`);
      if (selectedCategory !== 'ALL') params.push(`category=${selectedCategory}`);

      if (params.length > 0) {
        endpoint += `?${params.join('&')}`;
      }

      const response = await apiClient.request(endpoint);
      const expensesList = response.data || response || [];

      const processed = expensesList.map((item: any) => ({
        id: item.id,
        expenseNumber: item.expense_number || item.expenseNumber || `EXP-${item.id?.slice(0, 8)}`,
        category: String(item.category || 'OTHER').toUpperCase(),
        description: item.description || '',
        amount: Number(item.amount || 0), // the server sends money as text
        date: item.date,
        status: String(item.status || 'PENDING').toUpperCase(),
        vendor: item.vendor,
        receipt: item.receipt_url,
        notes: item.notes,
        submittedBy: item.salesman_name || '',
      }));

      setExpenses(processed);
    } catch (error) {
      console.error('Error loading expenses:', error);
      Alert.alert('Error', 'Failed to load expenses');
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadExpenses();
    setRefreshing(false);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'PENDING':
        return tone.warning;
      case 'APPROVED':
        return tone.success;
      case 'REJECTED':
        return tone.danger;
      case 'REIMBURSED':
        return tone.accent;
      default:
        return tone.neutral;
    }
  };

  const handleAddExpense = async () => {
    if (!newExpense.category || !newExpense.description || !newExpense.amount) {
      Alert.alert('Error', 'Please fill all required fields');
      return;
    }

    try {
      await apiClient.request('/expenses', {
        method: 'POST',
        body: JSON.stringify({
          category: newExpense.category,
          description: newExpense.description,
          amount: parseFloat(newExpense.amount),
          notes: [newExpense.vendor.trim() && `Vendor: ${newExpense.vendor.trim()}`, newExpense.notes.trim()].filter(Boolean).join('\n'),
          date: new Date().toISOString(),
        }),
      });

      Alert.alert('Success', 'Expense added successfully');
      setNewExpenseModal(false);
      setNewExpense({
        category: '',
        description: '',
        amount: '',
        vendor: '',
        notes: '',
      });
      loadExpenses();
    } catch (error) {
      Alert.alert('Error', 'Failed to add expense');
    }
  };

  const filteredExpenses = expenses.filter((exp) => {
    const statusMatch =
      selectedStatus === 'ALL' || exp.status === selectedStatus;
    const categoryMatch =
      selectedCategory === 'ALL' || exp.category === selectedCategory;
    return statusMatch && categoryMatch;
  });

  const totalAmount = filteredExpenses.reduce((sum, exp) => sum + exp.amount, 0);
  const pendingAmount = filteredExpenses
    .filter((exp) => exp.status === 'PENDING')
    .reduce((sum, exp) => sum + exp.amount, 0);

  if (loading && expenses.length === 0) {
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
        <View style={styles.headerContent}>
          <Text style={[styles.headerTitle, { color: tone.onHeader }]}>
            Expenses
          </Text>
          <Text style={[styles.headerSubtitle, { color: tone.onHeader }]}>
            {filteredExpenses.length} expenses
          </Text>
        </View>
        <TouchableOpacity
          style={styles.addBtn}
          onPress={() => setNewExpenseModal(true)}
        >
          <MaterialIcons name="add" size={24} color={theme.colors.primary} />
        </TouchableOpacity>
      </View>

      {/* Status Filter */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filterContainer}
        contentContainerStyle={styles.filterContent}
      >
        {statuses.map((status) => (
          <TouchableOpacity
            key={status}
            style={[
              styles.filterButton,
              {
                backgroundColor:
                  selectedStatus === status
                    ? theme.colors.primary
                    : theme.colors.card,
                borderColor: theme.colors.primary,
              },
            ]}
            onPress={() => setSelectedStatus(status)}
          >
            <Text
              style={[
                styles.filterText,
                {
                  color:
                    selectedStatus === status
                      ? theme.colors.background
                      : theme.colors.text,
                  fontWeight: selectedStatus === status ? '700' : '500',
                },
              ]}
            >
              {status}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* Category Filter */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.categoryFilterContainer}
        contentContainerStyle={styles.categoryFilterContent}
      >
        {categories.map((category) => (
          <TouchableOpacity
            key={category}
            style={[
              styles.categoryButton,
              {
                backgroundColor:
                  selectedCategory === category
                    ? categoryColors[category] || theme.colors.primary
                    : theme.colors.card,
              },
            ]}
            onPress={() => setSelectedCategory(category)}
          >
            <Text
              style={[
                styles.categoryText,
                {
                  color:
                    selectedCategory === category
                      ? tone.onAccent
                      : theme.colors.text,
                  fontWeight: selectedCategory === category ? '700' : '500',
                },
              ]}
            >
              {category}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* Stats */}
      <View style={[styles.statsContainer, { backgroundColor: theme.colors.card }]}>
        <View style={styles.statItem}>
          <Text style={[styles.statValue, { color: theme.colors.primary }]}>
            AED {totalAmount.toFixed(2)}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Total
          </Text>
        </View>
        <View style={[styles.statDivider, { backgroundColor: theme.colors.text }]} />
        <View style={styles.statItem}>
          <Text style={[styles.statValue, { color: tone.warning }]}>
            AED {pendingAmount.toFixed(2)}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Pending
          </Text>
        </View>
        <View style={[styles.statDivider, { backgroundColor: theme.colors.text }]} />
        <View style={styles.statItem}>
          <Text style={[styles.statValue, { color: theme.colors.primary }]}>
            {filteredExpenses.length}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Count
          </Text>
        </View>
      </View>

      {/* Expenses List */}
      <ScrollView
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        style={styles.listContainer}
      >
        {filteredExpenses.length === 0 ? (
          <View style={styles.emptyState}>
            <MaterialIcons
              name="receipt"
              size={48}
              color={theme.colors.text}
              style={{ opacity: 0.5 }}
            />
            <Text style={[styles.emptyText, { color: theme.colors.text }]}>
              No expenses found
            </Text>
          </View>
        ) : (
          filteredExpenses.map((expense) => (
            <View
              key={expense.id}
              style={[
                styles.expenseCard,
                {
                  backgroundColor: theme.colors.card,
                  borderLeftColor: categoryColors[expense.category] || tone.neutral,
                },
              ]}
            >
              {/* Header */}
              <View style={styles.cardHeader}>
                <View style={styles.headerLeft}>
                  <View
                    style={[
                      styles.categoryIcon,
                      {
                        backgroundColor:
                          categoryColors[expense.category] || tone.neutral,
                      },
                    ]}
                  >
                    <MaterialIcons
                      name={getCategoryIcon(expense.category)}
                      size={16}
                      color={tone.onAccent}
                    />
                  </View>
                  <View style={styles.headerInfo}>
                    <Text style={[styles.category, { color: theme.colors.text }]}>
                      {expense.category}
                    </Text>
                    <Text style={[styles.description, { color: theme.colors.text }]}>
                      {expense.description}
                    </Text>
                  </View>
                </View>
                <View style={styles.headerRight}>
                  <Text style={[styles.amount, { color: theme.colors.primary }]}>
                    AED {expense.amount.toFixed(2)}
                  </Text>
                  <View
                    style={[
                      styles.statusBadge,
                      { backgroundColor: getStatusColor(expense.status) },
                    ]}
                  >
                    <Text style={styles.statusText}>{expense.status}</Text>
                  </View>
                </View>
              </View>

              {/* Details */}
              <View style={styles.details}>
                <View style={styles.detailRow}>
                  <MaterialIcons
                    name="event"
                    size={14}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.detailText, { color: theme.colors.text }]}>
                    {new Date(expense.date).toLocaleDateString()}
                  </Text>
                </View>

                {expense.vendor && (
                  <View style={styles.detailRow}>
                    <MaterialIcons
                      name="business"
                      size={14}
                      color={theme.colors.primary}
                    />
                    <Text style={[styles.detailText, { color: theme.colors.text }]}>
                      {expense.vendor}
                    </Text>
                  </View>
                )}

                <View style={styles.detailRow}>
                  <MaterialIcons
                    name="person"
                    size={14}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.detailText, { color: theme.colors.text }]}>
                    {expense.submittedBy}
                  </Text>
                </View>

                {expense.notes && (
                  <View style={styles.detailRow}>
                    <MaterialIcons
                      name="note"
                      size={14}
                      color={theme.colors.primary}
                    />
                    <Text
                      style={[
                        styles.detailText,
                        { color: theme.colors.text },
                      ]}
                      numberOfLines={1}
                    >
                      {expense.notes}
                    </Text>
                  </View>
                )}
              </View>

              {/* Receipt Badge */}
              {expense.receipt && (
                <View style={styles.receiptBadge}>
                  <MaterialIcons
                    name="attachment"
                    size={12}
                    color={theme.colors.primary}
                  />
                  <Text
                    style={[
                      styles.receiptText,
                      { color: theme.colors.primary },
                    ]}
                  >
                    Receipt attached
                  </Text>
                </View>
              )}
            </View>
          ))
        )}
      </ScrollView>

      {/* Add Expense Modal */}
      <Modal
        visible={newExpenseModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setNewExpenseModal(false)}
      >
        <View style={[styles.modalOverlay, { backgroundColor: tone.overlay }]}>
          <View
            style={[
              styles.modalContent,
              { backgroundColor: theme.colors.card },
            ]}
          >
            {/* Modal Header */}
            <View
              style={[
                styles.modalHeader,
                { backgroundColor: theme.colors.primary },
              ]}
            >
              <Text
                style={[
                  styles.modalTitle,
                  { color: theme.colors.background },
                ]}
              >
                Add New Expense
              </Text>
              <TouchableOpacity
                onPress={() => setNewExpenseModal(false)}
              >
                <MaterialIcons
                  name="close"
                  size={24}
                  color={theme.colors.background}
                />
              </TouchableOpacity>
            </View>

            {/* Modal Content */}
            <ScrollView style={styles.modalBody}>
              {/* Category Selection */}
              <View style={styles.formSection}>
                <Text
                  style={[
                    styles.formLabel,
                    { color: theme.colors.text },
                  ]}
                >
                  Category *
                </Text>
                <View style={styles.categoryGrid}>
                  {categories.filter((c) => c !== 'ALL').map((cat) => (
                    <TouchableOpacity
                      key={cat}
                      style={[
                        styles.categoryOption,
                        {
                          backgroundColor:
                            newExpense.category === cat
                              ? categoryColors[cat]
                              : tone.raised,
                        },
                      ]}
                      onPress={() =>
                        setNewExpense({ ...newExpense, category: cat })
                      }
                    >
                      <Text
                        style={[
                          styles.categoryOptionText,
                          {
                            color:
                              newExpense.category === cat
                                ? tone.onAccent
                                : theme.colors.text,
                          },
                        ]}
                      >
                        {cat}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {/* Description */}
              <View style={styles.formSection}>
                <Text
                  style={[
                    styles.formLabel,
                    { color: theme.colors.text },
                  ]}
                >
                  Description *
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      color: theme.colors.text,
                      borderColor: theme.colors.primary,
                    },
                  ]}
                  placeholder="Enter description"
                  value={newExpense.description}
                  onChangeText={(text) =>
                    setNewExpense({ ...newExpense, description: text })
                  }
                  placeholderTextColor={tone.textFaint}
                />
              </View>

              {/* Amount */}
              <View style={styles.formSection}>
                <Text
                  style={[
                    styles.formLabel,
                    { color: theme.colors.text },
                  ]}
                >
                  Amount (AED) *
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      color: theme.colors.text,
                      borderColor: theme.colors.primary,
                    },
                  ]}
                  placeholder="Enter amount"
                  keyboardType="decimal-pad"
                  value={newExpense.amount}
                  onChangeText={(text) =>
                    setNewExpense({ ...newExpense, amount: text })
                  }
                  placeholderTextColor={tone.textFaint}
                />
              </View>

              {/* Vendor */}
              <View style={styles.formSection}>
                <Text
                  style={[
                    styles.formLabel,
                    { color: theme.colors.text },
                  ]}
                >
                  Vendor
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      color: theme.colors.text,
                      borderColor: theme.colors.primary,
                    },
                  ]}
                  placeholder="Enter vendor name"
                  value={newExpense.vendor}
                  onChangeText={(text) =>
                    setNewExpense({ ...newExpense, vendor: text })
                  }
                  placeholderTextColor={tone.textFaint}
                />
              </View>

              {/* Notes */}
              <View style={styles.formSection}>
                <Text
                  style={[
                    styles.formLabel,
                    { color: theme.colors.text },
                  ]}
                >
                  Notes
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.multilineInput,
                    {
                      color: theme.colors.text,
                      borderColor: theme.colors.primary,
                    },
                  ]}
                  placeholder="Enter notes"
                  multiline
                  numberOfLines={3}
                  value={newExpense.notes}
                  onChangeText={(text) =>
                    setNewExpense({ ...newExpense, notes: text })
                  }
                  placeholderTextColor={tone.textFaint}
                />
              </View>

              {/* Submit Button */}
              <TouchableOpacity
                style={[
                  styles.submitBtn,
                  { backgroundColor: theme.colors.primary },
                ]}
                onPress={handleAddExpense}
              >
                <Text style={styles.submitBtnText}>Submit Expense</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const getCategoryIcon = (category: string): any => {
  const icons: { [key: string]: string } = {
    FUEL: 'local-gas-station',
    MAINTENANCE: 'build',
    TOLL: 'road',
    ACCOMMODATION: 'hotel',
    MEALS: 'restaurant',
    OTHER: 'more-horiz',
  };
  return icons[category] || 'receipt';
};

const styles = themed(() => StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  headerContent: {
    flex: 1,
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
  addBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: tone.raised,
    justifyContent: 'center',
    alignItems: 'center',
  },
  filterContainer: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: tone.raised,
  },
  filterContent: {
    paddingHorizontal: 8,
    gap: 8,
  },
  filterButton: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1.5,
  },
  filterText: {
    fontSize: 13,
  },
  categoryFilterContainer: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  categoryFilterContent: {
    paddingHorizontal: 8,
    gap: 6,
  },
  categoryButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
  },
  categoryText: {
    fontSize: 12,
  },
  statsContainer: {
    flexDirection: 'row',
    paddingVertical: 12,
    marginHorizontal: 12,
    marginVertical: 8,
    borderRadius: 12,
  },
  statItem: {
    flex: 1,
    alignItems: 'center',
  },
  statValue: {
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 4,
  },
  statLabel: {
    fontSize: 11,
  },
  statDivider: {
    width: 1,
    height: 40,
    opacity: 0.3,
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
  expenseCard: {
    borderRadius: 12,
    padding: 16,
    marginVertical: 8,
    borderLeftWidth: 4,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  categoryIcon: {
    width: 36,
    height: 36,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerInfo: {
    flex: 1,
  },
  category: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 2,
  },
  description: {
    fontSize: 13,
    fontWeight: '700',
  },
  headerRight: {
    alignItems: 'flex-end',
    gap: 6,
  },
  amount: {
    fontSize: 14,
    fontWeight: '700',
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 4,
  },
  statusText: {
    color: tone.onAccent,
    fontSize: 10,
    fontWeight: '600',
  },
  details: {
    gap: 8,
    marginBottom: 12,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  detailText: {
    fontSize: 12,
  },
  receiptBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: tone.border,
  },
  receiptText: {
    fontSize: 11,
    fontWeight: '600',
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalContent: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '95%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  modalBody: {
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  formSection: {
    marginBottom: 20,
  },
  formLabel: {
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 8,
  },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  categoryOption: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    minWidth: '30%',
    alignItems: 'center',
  },
  categoryOptionText: {
    fontSize: 12,
    fontWeight: '600',
  },
  input: {
    borderWidth: 1.5,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
  },
  multilineInput: {
    paddingVertical: 10,
    textAlignVertical: 'top',
  },
  submitBtn: {
    paddingVertical: 14,
    borderRadius: 8,
    alignItems: 'center',
    marginBottom: 20,
  },
  submitBtnText: {
    color: tone.onAccent,
    fontSize: 14,
    fontWeight: '700',
  },
}));
