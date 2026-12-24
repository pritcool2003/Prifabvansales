import React from 'react';
import { View, Text, StyleSheet, ScrollView, Image, Linking, TouchableOpacity, Alert } from 'react-native';
import { apiClient } from '../../services/api';
import { useNavigation, useRoute } from '@react-navigation/native';

type InvoicePayload = {
    id?: string;
    invoiceNo?: string;
    status?: string;
    qrCode?: string;
    qrCodeUrl?: string;
    submissionStatus?: string;
    uuid?: string;
    grandTotal?: number;
    createdAt?: string;
    verificationUrl?: string;
};

const isImageLike = (value: string) => /^https?:\/\//.test(value) || /^data:image\//.test(value);

const InvoiceDetailsScreen = () => {
    const navigation = useNavigation<any>();
    const route = useRoute();
    const { invoice } = route.params as { invoice?: InvoicePayload };
    const safeInvoice = invoice || {};
    const qrSource = safeInvoice.qrCodeUrl || safeInvoice.qrCode || '';
    const hasQrImage = Boolean(qrSource && isImageLike(qrSource));
    const hasQrPayload = Boolean(safeInvoice.qrCode && !isImageLike(safeInvoice.qrCode));

    return (
        <ScrollView style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.title}>Invoice #{safeInvoice.invoiceNo || 'N/A'}</Text>
                <View style={[styles.badge, { backgroundColor: safeInvoice.status === 'PAID' ? '#16A34A' : '#D97706' }]}>
                    <Text style={styles.badgeText}>{safeInvoice.status || 'PENDING'}</Text>
                </View>
            </View>

            <View style={styles.card}>
                <Text style={styles.sectionTitle}>E-Invoicing Compliance</Text>
                <View style={styles.qrContainer}>
                    {hasQrImage ? (
                        <Image
                            source={{ uri: qrSource }}
                            style={styles.qrImage}
                            resizeMode="contain"
                            alt="Invoice QR code"
                            accessibilityLabel="Invoice QR code"
                        />
                    ) : hasQrPayload ? (
                        <View style={styles.qrPayloadBox}>
                            <Text style={styles.qrPayloadLabel}>QR payload received</Text>
                            <Text style={styles.qrPayloadValue} numberOfLines={4}>
                                {safeInvoice.qrCode}
                            </Text>
                        </View>
                    ) : (
                        <Text style={styles.errorText}>QR code not available</Text>
                    )}
                </View>

                {!!safeInvoice.verificationUrl && (
                    <TouchableOpacity
                        style={styles.verifyButton}
                        onPress={() => Linking.openURL(safeInvoice.verificationUrl as string)}
                    >
                        <Text style={styles.verifyButtonText}>Open Verification Link</Text>
                    </TouchableOpacity>
                )}

                {!!safeInvoice.id && (
                    <TouchableOpacity
                        style={styles.printButton}
                        onPress={() =>
                            navigation.navigate('PrintPreview', {
                                kind: 'invoices',
                                id: safeInvoice.id,
                                format: 'a4',
                            })
                        }
                    >
                        <Text style={styles.printButtonText}>Preview / PDF / Share / Reprint</Text>
                    </TouchableOpacity>
                )}

                {/* competitor coverage: email the tax invoice PDF to the customer (needs a connection; the server sends it) */}
                {!!safeInvoice.id && (
                    <TouchableOpacity
                        style={[styles.printButton, { backgroundColor: '#0F766E' }]}
                        testID="email-invoice"
                        onPress={async () => {
                            try {
                                const r: any = await apiClient.request(`/invoices/${safeInvoice.id}/email`, { method: 'POST', body: JSON.stringify({}) });
                                Alert.alert('Email', r?.status === 'SENT' ? `Invoice emailed to ${r.recipient}.` : `Not sent: ${r?.error || 'unknown reason'}`);
                            } catch (error: any) {
                                Alert.alert('Email', error?.message || 'Connect to the internet to email the invoice.');
                            }
                        }}
                    >
                        <Text style={styles.printButtonText}>Email invoice to customer</Text>
                    </TouchableOpacity>
                )}

                <View style={styles.row}>
                    <Text style={styles.label}>Submission Status:</Text>
                    <Text style={[styles.value, { color: safeInvoice.submissionStatus === 'SUBMITTED' ? '#16A34A' : '#DC2626' }]}>
                        {safeInvoice.submissionStatus || 'PENDING'}
                    </Text>
                </View>
                <View style={styles.row}>
                    <Text style={styles.label}>UUID:</Text>
                    <Text style={styles.valueSmall} numberOfLines={1}>{safeInvoice.uuid || 'N/A'}</Text>
                </View>
            </View>

            <View style={styles.card}>
                <Text style={styles.sectionTitle}>Details</Text>
                <View style={styles.row}>
                    <Text style={styles.label}>Total Amount:</Text>
                    <Text style={styles.total}>AED {Number(safeInvoice.grandTotal || 0).toFixed(2)}</Text>
                </View>
                <View style={styles.row}>
                    <Text style={styles.label}>Date:</Text>
                    <Text style={styles.value}>
                        {safeInvoice.createdAt ? new Date(safeInvoice.createdAt).toLocaleDateString() : 'N/A'}
                    </Text>
                </View>
            </View>
        </ScrollView>
    );
};

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#F9FAFB', padding: 16 },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
    title: { fontSize: 24, fontWeight: '700', color: '#111827' },
    badge: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12 },
    badgeText: { color: '#fff', fontWeight: '700', fontSize: 12 },
    card: { backgroundColor: '#fff', borderRadius: 8, padding: 16, marginBottom: 16, elevation: 2 },
    sectionTitle: { fontSize: 18, fontWeight: '700', marginBottom: 12, color: '#111827' },
    qrContainer: { alignItems: 'center', marginVertical: 12 },
    qrImage: { width: 220, height: 220, borderRadius: 8, backgroundColor: '#F3F4F6' },
    qrPayloadBox: { width: '100%', borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 8, padding: 12, backgroundColor: '#F9FAFB' },
    qrPayloadLabel: { fontSize: 12, color: '#6B7280', marginBottom: 6, fontWeight: '600' },
    qrPayloadValue: { color: '#111827', fontSize: 12 },
    errorText: { color: '#DC2626', fontStyle: 'italic' },
    verifyButton: { alignSelf: 'center', backgroundColor: '#DBEAFE', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 10 },
    verifyButtonText: { color: '#1D4ED8', fontWeight: '600', fontSize: 12 },
    printButton: { alignSelf: 'center', backgroundColor: '#DCFCE7', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 10 },
    printButtonText: { color: '#15803D', fontWeight: '700', fontSize: 12 },
    row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
    label: { color: '#6B7280', fontSize: 14 },
    value: { fontSize: 14, fontWeight: '600', color: '#111827' },
    valueSmall: { fontSize: 12, color: '#6B7280', flex: 1, textAlign: 'right', marginLeft: 10 },
    total: { fontSize: 18, fontWeight: '700', color: '#1D4ED8' }
});

export default InvoiceDetailsScreen;
