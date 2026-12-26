import { getServerCustomerId, getServerRef } from '../../services/customerIdentity';
import React, { useState, useEffect } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, SafeAreaView,
  ScrollView, Alert, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import { creditAPI } from '../../services/api';
import { themed, tone } from '../../theme';

interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  credit_limit: number;
  current_balance: number;
  status: string;
  is_blocked?: boolean;
}

const AgingBox = ({ label, value, color }: any) => (
  <View style={[styles.agingBox, { borderColor: color }]}>
    <Text style={[styles.agingValue, { color }]}>AED {(value || 0).toLocaleString()}</Text>
    <Text style={styles.agingLabel}>{label}</Text>
  </View>
);

const InfoRow = ({ icon, label, value }: any) => (
  <View>
    <View style={styles.infoRow}>
      <View style={styles.infoLabelContainer}>
        <Ionicons name={icon} size={20} color={tone.accent} style={{ marginRight: 12 }} />
        <Text style={styles.infoLabel}>{label}</Text>
      </View>
      <Text style={styles.infoValue}>{value || '—'}</Text>
    </View>
    <View style={styles.divider} />
  </View>
);

export default function CustomerDetailScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const customer = route.params?.customer as Customer | undefined;
  const [aging, setAging] = useState<any>(null);
  const [agingLoading, setAgingLoading] = useState(false);
  const [statement, setStatement] = useState<any>(null);
  const [statementInfo, setStatementInfo] = useState<{ cached: boolean; asOf: string | null; error?: string } | null>(null);

  useEffect(() => {
    if (customer?.id) {
      fetchAging();
    }
  }, [customer]);

  const fetchAging = async () => {
    setAgingLoading(true);
    try {
      // Server-computed statement (all of the customer's invoices, partial payments, allocations, credit notes,
      // on-account receipts). Falls back to the last cached copy when offline.
      // the local database id is not the server id: the statement endpoint is keyed by the server's customer id
      const serverCustomerId = getServerCustomerId(customer as any) || getServerRef(customer as any);
      if (!serverCustomerId) { setStatementInfo({ cached: false, asOf: null, error: 'This customer has not been synchronised yet.' }); return; }
      const { statement: st, cached, asOf } = await creditAPI.getStatement(serverCustomerId);
      setStatement(st);
      setStatementInfo({ cached, asOf });
      setAging({ '0-30': st.aging.current, '31-60': st.aging.d31_60, '61-90': st.aging.d61_90, '90+': st.aging.over90 });
    } catch (error: any) {
      console.error('Statement fetch error:', error);
      setStatementInfo({ cached: false, asOf: null, error: error?.message || 'Could not load the statement' });
    } finally {
      setAgingLoading(false);
    }
  };

  if (!customer) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Ionicons name="chevron-back" size={28} color={tone.onHeader} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Customer Detail</Text>
        </View>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: tone.danger, fontSize: 16 }}>Customer data not available.</Text>
        </View>
      </SafeAreaView>
    );
  }

  // Prefer the authoritative statement; before it loads show the balance delivered by the sync (also server-computed).
  const creditLimit = Number(statement?.customer?.creditLimit ?? customer.credit_limit ?? (customer as any).creditLimit ?? 0);
  const currentBalance = Number(statement?.balance?.netBalance ?? customer.current_balance ?? (customer as any).currentBalance ?? 0);
  const availableCredit = creditLimit - currentBalance;
  const isBlocked = Boolean(
    customer.is_blocked ||
    (customer as any).isBlocked ||
    String((customer as any).status || '').toUpperCase() === 'BLOCKED' ||
    (creditLimit > 0 && availableCredit < 0)
  );

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={28} color={tone.onHeader} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Customer Detail</Text>
        <View style={{ width: 28 }} />
      </View>

      <ScrollView showsVerticalScrollIndicator={false}>
        <View style={styles.content}>
          {/* Profile Card */}
          <View style={styles.profileCard}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>
                {customer.name ? customer.name[0].toUpperCase() : '?'}
              </Text>
            </View>
            <Text style={styles.customerName}>{customer.name}</Text>
            <View style={[styles.statusBadge, isBlocked && { backgroundColor: tone.dangerSoft }]}>
              <Text style={[styles.statusText, isBlocked && { color: tone.danger }]}>
                {isBlocked ? 'BLOCKED' : (customer.status || 'active').toUpperCase()}
              </Text>
            </View>
          </View>

          {/* Contact Info */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Contact Information</Text>
            <InfoRow icon="mail-outline" label="Email" value={customer.email} />
            <InfoRow icon="call-outline" label="Phone" value={customer.phone} />
            <InfoRow icon="location-outline" label="City" value={customer.city} />
            <InfoRow icon="home-outline" label="Address" value={customer.address} />
          </View>

          {/* Financial Information */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Financial Information</Text>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Credit Limit</Text>
              <Text style={styles.infoValue}>AED {creditLimit.toLocaleString()}</Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Current Balance</Text>
              <Text style={[styles.infoValue, { color: currentBalance > 0 ? tone.danger : tone.success }]}>
                AED {currentBalance.toLocaleString()}
              </Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Available Credit</Text>
              <Text style={[styles.infoValue, { color: availableCredit < 0 ? tone.danger : tone.success }]}>
                AED {availableCredit.toLocaleString()}
              </Text>
            </View>
          </View>

          {statementInfo && (
            <Text style={{ marginHorizontal: 16, marginBottom: 6, color: statementInfo.error ? tone.danger : tone.textMuted, fontSize: 12 }}>
              {statementInfo.error
                ? `Balance could not be refreshed: ${statementInfo.error}`
                : `${statementInfo.cached ? 'Offline copy' : 'Updated'} ${statementInfo.asOf ? new Date(statementInfo.asOf).toLocaleString() : ''}`}
            </Text>
          )}
          {statement && (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Receivables</Text>
              <View style={styles.infoRow}><Text style={styles.infoLabel}>Open invoices ({statement.balance?.openInvoiceCount ?? statement.openInvoices?.length ?? 0})</Text><Text style={styles.infoValue}>AED {Number(statement.balance.invoiceOutstanding).toLocaleString()}</Text></View>
              <View style={styles.divider} />
              <View style={styles.infoRow}><Text style={styles.infoLabel}>Unapplied receipts</Text><Text style={styles.infoValue}>AED {Number(statement.balance.unappliedOnAccount).toLocaleString()}</Text></View>
              <View style={styles.divider} />
              <View style={styles.infoRow}><Text style={styles.infoLabel}>Unapplied credit notes</Text><Text style={styles.infoValue}>AED {Number(statement.balance.unappliedCreditNotes).toLocaleString()}</Text></View>
              <View style={styles.divider} />
              <View style={styles.infoRow}><Text style={styles.infoLabel}>Debit notes owed</Text><Text style={styles.infoValue}>AED {Number(statement.balance.debitNotesOutstanding).toLocaleString()}</Text></View>
              <View style={styles.divider} />
              <View style={styles.infoRow}><Text style={styles.infoLabel}>PDC in hand (not netted)</Text><Text style={styles.infoValue}>AED {Number(statement.balance.pdcInHand).toLocaleString()}</Text></View>
            </View>
          )}

          {/* Aging Summary */}
          {agingLoading ? (
            <ActivityIndicator size="small" color={tone.accent} style={{ marginVertical: 16 }} />
          ) : aging && (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Aging Summary</Text>
              <View style={styles.agingRow}>
                <AgingBox label="0–30 days" value={aging['0-30'] || 0} color={tone.success} />
                <AgingBox label="31–60 days" value={aging['31-60'] || 0} color={tone.warning} />
                <AgingBox label="61–90 days" value={aging['61-90'] || 0} color={tone.danger} />
                <AgingBox label="90+ days" value={aging['90+'] || 0} color={tone.danger} />
              </View>
            </View>
          )}

          {/* Actions */}
          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.actionButton, isBlocked && { opacity: 0.5 }]}
              disabled={isBlocked}
              onPress={() => {
                if (isBlocked) {
                  Alert.alert('Customer Blocked', 'This customer has exceeded their credit limit and cannot place new orders.');
                } else {
                  navigation.navigate('CreateOrder', { customer });
                }
              }}
            >
              <Ionicons name="receipt-outline" size={20} color={tone.accent} style={styles.actionIcon} />
              <Text style={styles.actionButtonText}>Create Order</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.actionButton}
              onPress={() => navigation.navigate('NewCollection', { customer })}
            >
              <Ionicons name="card-outline" size={20} color={tone.accent} style={styles.actionIcon} />
              <Text style={styles.actionButtonText}>Record Payment</Text>
            </TouchableOpacity>

            {/* competitor coverage: surveys/audits and asset checks during the visit */}
            <TouchableOpacity
              style={styles.actionButton}
              onPress={() => navigation.navigate('FieldWork', { customer: { id: customer.id, serverId: (customer as any).serverId ?? (customer as any).server_id, name: customer.name } })}
              testID="visit-tools"
            >
              <Ionicons name="clipboard-outline" size={20} color={tone.accent} style={styles.actionIcon} />
              <Text style={styles.actionButtonText}>{'Surveys & Assets'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, backgroundColor: tone.header, borderBottomWidth: 1, borderBottomColor: tone.header },
  headerTitle: { fontSize: 18, fontWeight: '600', color: tone.onHeader },
  content: { padding: 16 },
  profileCard: { backgroundColor: tone.surface, borderRadius: 12, padding: 24, alignItems: 'center', marginBottom: 16, elevation: 2 },
  avatar: { width: 80, height: 80, borderRadius: 40, backgroundColor: tone.accent, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  avatarText: { fontSize: 24, fontWeight: 'bold', color: tone.onAccent },
  customerName: { fontSize: 24, fontWeight: 'bold', color: tone.text, marginBottom: 12, textAlign: 'center' },
  statusBadge: { backgroundColor: tone.successSoft, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6 },
  statusText: { color: tone.success, fontSize: 12, fontWeight: '600' },
  section: { backgroundColor: tone.surface, borderRadius: 12, padding: 16, marginBottom: 16, elevation: 2 },
  sectionTitle: { fontSize: 16, fontWeight: '600', color: tone.text, marginBottom: 16 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12 },
  infoLabelContainer: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  infoLabel: { fontSize: 14, color: tone.textMuted, fontWeight: '500' },
  infoValue: { fontSize: 14, color: tone.text, fontWeight: '600', flex: 1, textAlign: 'right' },
  divider: { height: 1, backgroundColor: tone.raised },
  actions: { gap: 12, marginBottom: 32 },
  actionButton: { backgroundColor: tone.accentSoft, borderWidth: 1, borderColor: tone.accent, borderRadius: 8, paddingVertical: 12, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  actionIcon: { marginRight: 8 },
  actionButtonText: { color: tone.accent, fontSize: 16, fontWeight: '600' },
  agingRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  agingBox: { flex: 1, borderWidth: 1, borderRadius: 8, padding: 8, alignItems: 'center', backgroundColor: tone.bg },
  agingValue: { fontSize: 11, fontWeight: 'bold', marginBottom: 4, textAlign: 'center' },
  agingLabel: { fontSize: 10, color: tone.textMuted, textAlign: 'center' },
}));
