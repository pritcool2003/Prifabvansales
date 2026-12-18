import React, { useState, useEffect } from 'react';
import {
  View,
  ScrollView,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  StyleSheet,
  RefreshControl,
  Image,
  Modal,
  FlatList,
} from 'react-native';
import { useTheme } from '@react-navigation/native';
import { MaterialIcons } from '@expo/vector-icons';
import { apiClient } from '../../services/api';
import { deviceService, DeviceError } from '../../services/device';

interface MerchandisingReport {
  id: string;
  reportNumber: string;
  customerId: string;
  customerName: string;
  location: string;
  date: string;
  compliance: number;
  beforePhotos: number;
  afterPhotos: number;
  status: 'DRAFT' | 'SUBMITTED' | 'REVIEWED' | 'APPROVED';
  notes: string;
}

export const MerchandisingScreen = () => {
  const theme = useTheme();
  const [reports, setReports] = useState<MerchandisingReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [modalVisible, setModalVisible] = useState(false);
  const [selectedReport, setSelectedReport] = useState<MerchandisingReport | null>(null);
  const [newReportModal, setNewReportModal] = useState(false);
  const [photos, setPhotos] = useState<{ uri: string; type: string }[]>([]);
  const [complianceScore, setComplianceScore] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const statuses = ['ALL', 'DRAFT', 'SUBMITTED', 'REVIEWED', 'APPROVED'];

  useEffect(() => {
    loadReports();
  }, [selectedStatus]);

  const loadReports = async () => {
    try {
      setLoading(true);
      const endpoint =
        selectedStatus === 'ALL'
          ? '/mobile/merchandising'
          : `/mobile/merchandising?status=${selectedStatus}`;

      const response = await apiClient.request(endpoint);
      const reportsList = response.data || response || [];

      const processed = reportsList.map((item: any) => ({
        id: item.id,
        reportNumber: item.reportNumber || `MER-${item.id?.slice(0, 8)}`,
        customerId: item.customerId,
        customerName: item.customer?.name || item.customerName || 'Unknown',
        location: item.customer?.address || 'Unknown',
        date: item.visitDate || item.date,
        compliance: item.complianceScore || 0,
        beforePhotos: item.photos?.filter((p: any) => p.photoType === 'BEFORE').length || 0,
        afterPhotos: item.photos?.filter((p: any) => p.photoType === 'AFTER').length || 0,
        status: item.status || 'DRAFT',
        notes: item.notes || '',
      }));

      setReports(processed);
    } catch (error) {
      console.error('Error loading reports:', error);
      Alert.alert('Error', 'Failed to load merchandising reports');
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadReports();
    setRefreshing(false);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'DRAFT':
        return '#999';
      case 'SUBMITTED':
        return '#ffa500';
      case 'REVIEWED':
        return '#3b82f6';
      case 'APPROVED':
        return '#51cf66';
      default:
        return '#999';
    }
  };

  const addPhoto = async (
    type: 'BEFORE' | 'AFTER' | 'PLANOGRAM' | 'COMPETITOR',
    source: 'camera' | 'gallery'
  ) => {
    try {
      if (source === 'camera') {
        const media = await deviceService.capturePhoto({
          quality: 0.7,
          saveToOfflineQueue: true,
        });
        if (media?.uri) setPhotos((prev) => [...prev, { uri: media.uri, type }]);
        return;
      }

      const media = await deviceService.pickFromGallery({
        selectionLimit: 5,
        quality: 0.7,
        saveToOfflineQueue: true,
      });
      if (media.length) {
        setPhotos((prev) => [
          ...prev,
          ...media.map((item) => ({ uri: item.uri, type })),
        ]);
      }
    } catch (error) {
      const message =
        error instanceof DeviceError
          ? error.message
          : 'Unable to add merchandising photo.';
      Alert.alert('Photo unavailable', message);
    }
  };

  const takePhoto = (type: 'BEFORE' | 'AFTER' | 'PLANOGRAM' | 'COMPETITOR') => {
    Alert.alert('Add photo', 'Choose a source', [
      { text: 'Camera', onPress: () => addPhoto(type, 'camera') },
      { text: 'Gallery', onPress: () => addPhoto(type, 'gallery') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const submitReport = async () => {
    if (photos.length === 0) {
      Alert.alert('Error', 'Please take at least one photo');
      return;
    }

    setSubmitting(true);
    try {
      // Upload photos
      const uploadedPhotos = await Promise.all(
        photos.map(async (photo) => {
          const formData = new FormData();
          formData.append('photo', {
            uri: photo.uri,
            name: `merch_${Date.now()}.jpg`,
            type: 'image/jpeg',
          } as any);

          const response = await apiClient.request('/merchandising/photos', {
            method: 'POST',
            body: formData,
          });
          return {
            photoUrl: response.photoUrl,
            photoType: photo.type,
          };
        })
      );

      // Submit report
      await apiClient.request('/merchandising', {
        method: 'POST',
        body: JSON.stringify({
          complianceScore,
          photos: uploadedPhotos,
          notes: 'Merchandising visit',
          visitDate: new Date().toISOString(),
        }),
      });

      Alert.alert('Success', 'Merchandising report submitted');
      setNewReportModal(false);
      setPhotos([]);
      setComplianceScore(0);
      loadReports();
    } catch (error) {
      console.error(error);
      Alert.alert('Error', 'Failed to submit report');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredReports =
    selectedStatus === 'ALL'
      ? reports
      : reports.filter((r) => r.status === selectedStatus);

  const avgCompliance =
    filteredReports.length > 0
      ? Math.round(
          filteredReports.reduce((sum, r) => sum + r.compliance, 0) /
            filteredReports.length
        )
      : 0;

  if (loading && reports.length === 0) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      {/* Header */}
      <View style={[styles.header, { backgroundColor: theme.colors.primary }]}>
        <View style={styles.headerContent}>
          <Text style={[styles.headerTitle, { color: theme.colors.background }]}>
            Merchandising
          </Text>
          <Text style={[styles.headerSubtitle, { color: theme.colors.background }]}>
            {filteredReports.length} reports
          </Text>
        </View>
        <TouchableOpacity
          style={styles.addBtn}
          onPress={() => setNewReportModal(true)}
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

      {/* Stats */}
      <View style={[styles.statsContainer, { backgroundColor: theme.colors.card }]}>
        <View style={styles.statItem}>
          <Text style={[styles.statValue, { color: theme.colors.primary }]}>
            {filteredReports.length}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Reports
          </Text>
        </View>
        <View style={[styles.statDivider, { backgroundColor: theme.colors.text }]} />
        <View style={styles.statItem}>
          <Text style={[styles.statValue, { color: theme.colors.primary }]}>
            {avgCompliance}%
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Avg Compliance
          </Text>
        </View>
        <View style={[styles.statDivider, { backgroundColor: theme.colors.text }]} />
        <View style={styles.statItem}>
          <Text style={[styles.statValue, { color: theme.colors.primary }]}>
            {reports.filter((r) => r.status === 'APPROVED').length}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Approved
          </Text>
        </View>
      </View>

      {/* Reports List */}
      <ScrollView
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        style={styles.listContainer}
      >
        {filteredReports.length === 0 ? (
          <View style={styles.emptyState}>
            <MaterialIcons
              name="image-search"
              size={48}
              color={theme.colors.text}
              style={{ opacity: 0.5 }}
            />
            <Text style={[styles.emptyText, { color: theme.colors.text }]}>
              No reports found
            </Text>
          </View>
        ) : (
          filteredReports.map((report) => (
            <TouchableOpacity
              key={report.id}
              style={[
                styles.reportCard,
                {
                  backgroundColor: theme.colors.card,
                  borderLeftColor: getStatusColor(report.status),
                },
              ]}
              onPress={() => {
                setSelectedReport(report);
                setModalVisible(true);
              }}
            >
              {/* Header */}
              <View style={styles.cardHeader}>
                <View style={styles.headerInfo}>
                  <Text style={[styles.reportNumber, { color: theme.colors.text }]}>
                    {report.reportNumber}
                  </Text>
                  <Text style={[styles.customerName, { color: theme.colors.text }]}>
                    {report.customerName}
                  </Text>
                </View>
                <View
                  style={[
                    styles.statusBadge,
                    { backgroundColor: getStatusColor(report.status) },
                  ]}
                >
                  <Text style={styles.statusText}>{report.status}</Text>
                </View>
              </View>

              {/* Details */}
              <View style={styles.details}>
                <View style={styles.detailRow}>
                  <MaterialIcons
                    name="location-on"
                    size={14}
                    color={theme.colors.primary}
                  />
                  <Text
                    style={[styles.detailText, { color: theme.colors.text }]}
                    numberOfLines={1}
                  >
                    {report.location}
                  </Text>
                </View>

                <View style={styles.detailRow}>
                  <MaterialIcons
                    name="event"
                    size={14}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.detailText, { color: theme.colors.text }]}>
                    {new Date(report.date).toLocaleDateString()}
                  </Text>
                </View>
              </View>

              {/* Compliance Score */}
              <View style={styles.complianceContainer}>
                <View style={styles.complianceLabel}>
                  <MaterialIcons
                    name="assessment"
                    size={16}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.complianceText, { color: theme.colors.text }]}>
                    Compliance
                  </Text>
                </View>
                <View style={styles.scoreBar}>
                  <View
                    style={[
                      styles.scoreFill,
                      {
                        width: `${report.compliance}%`,
                        backgroundColor: '#51cf66',
                      },
                    ]}
                  />
                </View>
                <Text
                  style={[
                    styles.scoreValue,
                    { color: theme.colors.primary },
                  ]}
                >
                  {report.compliance}%
                </Text>
              </View>

              {/* Photo Summary */}
              <View style={styles.photoSummary}>
                <View style={styles.photoItem}>
                  <MaterialIcons
                    name="image"
                    size={14}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.photoText, { color: theme.colors.text }]}>
                    Before: {report.beforePhotos}
                  </Text>
                </View>
                <View style={styles.photoItem}>
                  <MaterialIcons
                    name="image"
                    size={14}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.photoText, { color: theme.colors.text }]}>
                    After: {report.afterPhotos}
                  </Text>
                </View>
              </View>
            </TouchableOpacity>
          ))
        )}
      </ScrollView>

      {/* New Report Modal */}
      <Modal
        visible={newReportModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => {
          setNewReportModal(false);
          setPhotos([]);
          setComplianceScore(0);
        }}
      >
        <View style={[styles.modalOverlay, { backgroundColor: 'rgba(0,0,0,0.5)' }]}>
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
                New Merchandising Report
              </Text>
              <TouchableOpacity
                onPress={() => {
                  setNewReportModal(false);
                  setPhotos([]);
                  setComplianceScore(0);
                }}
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
              {/* Photo Sections */}
              <View style={styles.photoSection}>
                <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>
                  Before Photos
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.photoList}
                >
                  <TouchableOpacity
                    style={[
                      styles.addPhotoBtn,
                      { borderColor: theme.colors.primary },
                    ]}
                    onPress={() => takePhoto('BEFORE')}
                  >
                    <MaterialIcons
                      name="add-a-photo"
                      size={28}
                      color={theme.colors.primary}
                    />
                  </TouchableOpacity>
                  {photos
                    .filter((p) => p.type === 'BEFORE')
                    .map((photo, index) => (
                      <Image
                        key={index}
                        source={{ uri: photo.uri }}
                        style={styles.photo}
                      />
                    ))}
                </ScrollView>
              </View>

              <View style={styles.photoSection}>
                <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>
                  After Photos
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.photoList}
                >
                  <TouchableOpacity
                    style={[
                      styles.addPhotoBtn,
                      { borderColor: theme.colors.primary },
                    ]}
                    onPress={() => takePhoto('AFTER')}
                  >
                    <MaterialIcons
                      name="add-a-photo"
                      size={28}
                      color={theme.colors.primary}
                    />
                  </TouchableOpacity>
                  {photos
                    .filter((p) => p.type === 'AFTER')
                    .map((photo, index) => (
                      <Image
                        key={index}
                        source={{ uri: photo.uri }}
                        style={styles.photo}
                      />
                    ))}
                </ScrollView>
              </View>

              {/* Compliance Score */}
              <View style={styles.photoSection}>
                <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>
                  Compliance Score: {complianceScore}%
                </Text>
                <View style={styles.scoreButtons}>
                  {[0, 25, 50, 75, 100].map((score) => (
                    <TouchableOpacity
                      key={score}
                      style={[
                        styles.scoreBtn,
                        {
                          backgroundColor:
                            complianceScore === score
                              ? theme.colors.primary
                              : 'rgba(0,0,0,0.1)',
                        },
                      ]}
                      onPress={() => setComplianceScore(score)}
                    >
                      <Text
                        style={[
                          styles.scoreBtnText,
                          {
                            color:
                              complianceScore === score
                                ? '#fff'
                                : theme.colors.text,
                          },
                        ]}
                      >
                        {score}%
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {/* Submit Button */}
              <TouchableOpacity
                style={[
                  styles.submitBtn,
                  {
                    backgroundColor: theme.colors.primary,
                    opacity: submitting ? 0.6 : 1,
                  },
                ]}
                onPress={submitReport}
                disabled={submitting}
              >
                <Text style={styles.submitBtnText}>
                  {submitting ? 'Submitting...' : 'Submit Report'}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Report Details Modal */}
      {selectedReport && (
        <Modal
          visible={modalVisible}
          animationType="slide"
          transparent={true}
          onRequestClose={() => setModalVisible(false)}
        >
          <View style={[styles.modalOverlay, { backgroundColor: 'rgba(0,0,0,0.5)' }]}>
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
                  {selectedReport.reportNumber}
                </Text>
                <TouchableOpacity onPress={() => setModalVisible(false)}>
                  <MaterialIcons
                    name="close"
                    size={24}
                    color={theme.colors.background}
                  />
                </TouchableOpacity>
              </View>

              {/* Modal Content */}
              <ScrollView style={styles.modalBody}>
                <View style={styles.detailsSection}>
                  <Text
                    style={[
                      styles.sectionTitle,
                      { color: theme.colors.text },
                    ]}
                  >
                    Customer
                  </Text>
                  <View style={styles.detailItem}>
                    <Text style={[styles.label, { color: theme.colors.text }]}>
                      {selectedReport.customerName}
                    </Text>
                    <Text
                      style={[styles.value, { color: theme.colors.text }]}
                    >
                      {selectedReport.location}
                    </Text>
                  </View>
                </View>

                <View style={styles.detailsSection}>
                  <Text
                    style={[
                      styles.sectionTitle,
                      { color: theme.colors.text },
                    ]}
                  >
                    Report Details
                  </Text>
                  <View style={styles.detailItem}>
                    <Text style={[styles.label, { color: theme.colors.text }]}>
                      Date
                    </Text>
                    <Text
                      style={[styles.value, { color: theme.colors.text }]}
                    >
                      {new Date(selectedReport.date).toLocaleDateString()}
                    </Text>
                  </View>
                  <View style={styles.detailItem}>
                    <Text style={[styles.label, { color: theme.colors.text }]}>
                      Compliance
                    </Text>
                    <Text
                      style={[
                        styles.value,
                        { color: theme.colors.primary },
                      ]}
                    >
                      {selectedReport.compliance}%
                    </Text>
                  </View>
                  <View style={styles.detailItem}>
                    <Text style={[styles.label, { color: theme.colors.text }]}>
                      Status
                    </Text>
                    <View
                      style={[
                        styles.statusBadge,
                        {
                          backgroundColor: getStatusColor(
                            selectedReport.status
                          ),
                        },
                      ]}
                    >
                      <Text style={styles.statusText}>
                        {selectedReport.status}
                      </Text>
                    </View>
                  </View>
                </View>

                <View style={styles.detailsSection}>
                  <Text
                    style={[
                      styles.sectionTitle,
                      { color: theme.colors.text },
                    ]}
                  >
                    Photos
                  </Text>
                  <View style={styles.photoCountRow}>
                    <View style={styles.photoCountItem}>
                      <MaterialIcons
                        name="image"
                        size={16}
                        color={theme.colors.primary}
                      />
                      <Text
                        style={[
                          styles.photoCountText,
                          { color: theme.colors.text },
                        ]}
                      >
                        Before: {selectedReport.beforePhotos}
                      </Text>
                    </View>
                    <View style={styles.photoCountItem}>
                      <MaterialIcons
                        name="image"
                        size={16}
                        color={theme.colors.primary}
                      />
                      <Text
                        style={[
                          styles.photoCountText,
                          { color: theme.colors.text },
                        ]}
                      >
                        After: {selectedReport.afterPhotos}
                      </Text>
                    </View>
                  </View>
                </View>

                {selectedReport.notes && (
                  <View style={styles.detailsSection}>
                    <Text
                      style={[
                        styles.sectionTitle,
                        { color: theme.colors.text },
                      ]}
                    >
                      Notes
                    </Text>
                    <Text
                      style={[styles.notesText, { color: theme.colors.text }]}
                    >
                      {selectedReport.notes}
                    </Text>
                  </View>
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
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
    backgroundColor: 'rgba(0,0,0,0.08)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  filterContainer: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: 'rgba(0,0,0,0.02)',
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
    fontSize: 16,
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
  reportCard: {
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
  headerInfo: {
    flex: 1,
  },
  reportNumber: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },
  customerName: {
    fontSize: 13,
    opacity: 0.7,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  statusText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '600',
  },
  details: {
    gap: 6,
    marginBottom: 12,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  detailText: {
    fontSize: 12,
    flex: 1,
  },
  complianceContainer: {
    gap: 8,
    marginBottom: 12,
  },
  complianceLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  complianceText: {
    fontSize: 12,
    fontWeight: '600',
  },
  scoreBar: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(0,0,0,0.1)',
    overflow: 'hidden',
  },
  scoreFill: {
    height: '100%',
  },
  scoreValue: {
    fontSize: 12,
    fontWeight: '600',
  },
  photoSummary: {
    flexDirection: 'row',
    gap: 12,
  },
  photoItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  photoText: {
    fontSize: 11,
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
  photoSection: {
    marginBottom: 20,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 12,
  },
  photoList: {
    flexDirection: 'row',
  },
  addPhotoBtn: {
    width: 90,
    height: 90,
    borderRadius: 8,
    borderWidth: 2,
    borderStyle: 'dashed',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
  },
  photo: {
    width: 90,
    height: 90,
    borderRadius: 8,
    marginRight: 8,
  },
  scoreButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  scoreBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  scoreBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  submitBtn: {
    paddingVertical: 14,
    borderRadius: 8,
    alignItems: 'center',
    marginBottom: 20,
  },
  submitBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  detailsSection: {
    marginBottom: 20,
  },
  detailItem: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0,0,0,0.05)',
  },
  label: {
    fontSize: 12,
  },
  value: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 4,
  },
  photoCountRow: {
    flexDirection: 'row',
    gap: 16,
  },
  photoCountItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  photoCountText: {
    fontSize: 12,
    fontWeight: '600',
  },
  notesText: {
    fontSize: 13,
    lineHeight: 20,
  },
});
