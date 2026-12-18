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

interface Vehicle {
  id: string;
  vehicleNumber: string;
  licensePlate: string;
  type: string;
  driver: string;
  driverId: string;
  status: 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';
  capacity: number;
  currentLoad: number;
  location?: string;
  lastService?: string;
  nextService?: string;
  mileage: number;
  fuelLevel: number;
}

export const VehicleManagementScreen = () => {
  const theme = useTheme();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingField, setEditingField] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');

  const statuses = ['ALL', 'ACTIVE', 'MAINTENANCE', 'INACTIVE'];
  const vehicleStatuses: Vehicle['status'][] = ['ACTIVE', 'MAINTENANCE', 'INACTIVE'];

  useEffect(() => {
    loadVehicles();
  }, [selectedStatus]);

  const loadVehicles = async () => {
    try {
      setLoading(true);
      const endpoint =
        selectedStatus === 'ALL'
          ? '/vehicles'
          : `/vehicles?status=${selectedStatus}`;

      const response = await apiClient.request(endpoint);
      const vehiclesList = response.data || response || [];

      const processed = vehiclesList.map((item: any) => ({
        id: item.id,
        vehicleNumber: item.vehicleNumber || `VH-${item.id?.slice(0, 8)}`,
        licensePlate: item.licensePlate || 'N/A',
        type: item.type || 'Van',
        driver: item.driver?.name || item.driverName || 'Unassigned',
        driverId: item.driverId,
        status: item.status || 'ACTIVE',
        capacity: item.capacity || 0,
        currentLoad: item.currentLoad || 0,
        location: item.lastLocation || item.location,
        lastService: item.lastService,
        nextService: item.nextService,
        mileage: item.mileage || 0,
        fuelLevel: item.fuelLevel || 0,
      }));

      setVehicles(processed);
    } catch (error) {
      console.error('Error loading vehicles:', error);
      Alert.alert('Error', 'Failed to load vehicles');
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadVehicles();
    setRefreshing(false);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'ACTIVE':
        return '#51cf66';
      case 'MAINTENANCE':
        return '#ffa500';
      case 'INACTIVE':
        return '#ff6b6b';
      default:
        return '#999';
    }
  };

  const handleUpdateField = async (field: string, value: string | number) => {
    if (!selectedVehicle) return;

    try {
      const updateData: any = { [field]: value };
      if (field === 'fuelLevel') {
        updateData.fuelLevel = parseFloat(String(value));
      } else if (field === 'mileage') {
        updateData.mileage = parseFloat(String(value));
      } else if (field === 'status') {
        updateData.status = value;
      }

      await apiClient.request(`/vehicles/${selectedVehicle.id}`, {
        method: 'PUT',
        body: JSON.stringify(updateData),
      });

      Alert.alert('Success', `${field} updated successfully`);
      setEditingField(null);
      loadVehicles();

      const updatedVehicle = {
        ...selectedVehicle,
        [field]: value,
      };
      setSelectedVehicle(updatedVehicle);
    } catch (error) {
      Alert.alert('Error', `Failed to update ${field}`);
    }
  };

  const handleChangeStatus = async (newStatus: Vehicle['status']) => {
    if (!selectedVehicle) return;

    try {
      await apiClient.request(`/vehicles/${selectedVehicle.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: newStatus }),
      });

      Alert.alert('Success', `Status updated to ${newStatus}`);
      setEditingField(null);
      loadVehicles();

      const updatedVehicle = {
        ...selectedVehicle,
        status: newStatus,
      };
      setSelectedVehicle(updatedVehicle);
    } catch (error) {
      Alert.alert('Error', 'Failed to update status');
    }
  };

  const filteredVehicles =
    selectedStatus === 'ALL'
      ? vehicles
      : vehicles.filter((v) => v.status === selectedStatus);

  const totalCapacity = filteredVehicles.reduce((sum, v) => sum + v.capacity, 0);
  const totalLoad = filteredVehicles.reduce((sum, v) => sum + v.currentLoad, 0);
  const utilization =
    totalCapacity > 0 ? Math.round((totalLoad / totalCapacity) * 100) : 0;

  if (loading && vehicles.length === 0) {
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
        <Text style={[styles.headerTitle, { color: theme.colors.background }]}>
          Vehicle Management
        </Text>
        <Text style={[styles.headerSubtitle, { color: theme.colors.background }]}>
          {filteredVehicles.length} vehicles
        </Text>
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
            {filteredVehicles.length}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Total Vehicles
          </Text>
        </View>
        <View style={[styles.statDivider, { backgroundColor: theme.colors.text }]} />
        <View style={styles.statItem}>
          <Text style={[styles.statValue, { color: '#51cf66' }]}>
            {vehicles.filter((v) => v.status === 'ACTIVE').length}
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Active
          </Text>
        </View>
        <View style={[styles.statDivider, { backgroundColor: theme.colors.text }]} />
        <View style={styles.statItem}>
          <Text style={[styles.statValue, { color: theme.colors.primary }]}>
            {utilization}%
          </Text>
          <Text style={[styles.statLabel, { color: theme.colors.text }]}>
            Utilization
          </Text>
        </View>
      </View>

      {/* Vehicles Grid */}
      <ScrollView
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        style={styles.listContainer}
      >
        {filteredVehicles.length === 0 ? (
          <View style={styles.emptyState}>
            <MaterialIcons
              name="directions-car"
              size={48}
              color={theme.colors.text}
              style={{ opacity: 0.5 }}
            />
            <Text style={[styles.emptyText, { color: theme.colors.text }]}>
              No vehicles found
            </Text>
          </View>
        ) : (
          filteredVehicles.map((vehicle) => (
            <TouchableOpacity
              key={vehicle.id}
              style={[
                styles.vehicleCard,
                {
                  backgroundColor: theme.colors.card,
                  borderLeftColor: getStatusColor(vehicle.status),
                },
              ]}
              onPress={() => {
                setSelectedVehicle(vehicle);
                setModalVisible(true);
              }}
            >
              {/* Header */}
              <View style={styles.cardHeader}>
                <View>
                  <Text style={[styles.vehicleNumber, { color: theme.colors.text }]}>
                    {vehicle.vehicleNumber}
                  </Text>
                  <Text style={[styles.licensePlate, { color: theme.colors.text }]}>
                    {vehicle.licensePlate}
                  </Text>
                </View>
                <View
                  style={[
                    styles.statusBadge,
                    { backgroundColor: getStatusColor(vehicle.status) },
                  ]}
                >
                  <Text style={styles.statusText}>{vehicle.status}</Text>
                </View>
              </View>

              {/* Details Grid */}
              <View style={styles.detailsGrid}>
                <View style={styles.detailCell}>
                  <MaterialIcons
                    name="person"
                    size={16}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.detailLabel, { color: theme.colors.text }]}>
                    Driver
                  </Text>
                  <Text style={[styles.detailValue, { color: theme.colors.text }]}>
                    {vehicle.driver}
                  </Text>
                </View>

                <View style={styles.detailCell}>
                  <MaterialIcons
                    name="local-shipping"
                    size={16}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.detailLabel, { color: theme.colors.text }]}>
                    Type
                  </Text>
                  <Text style={[styles.detailValue, { color: theme.colors.text }]}>
                    {vehicle.type}
                  </Text>
                </View>

                <View style={styles.detailCell}>
                  <MaterialIcons
                    name="whatshot"
                    size={16}
                    color={vehicle.fuelLevel > 50 ? '#51cf66' : '#ffa500'}
                  />
                  <Text style={[styles.detailLabel, { color: theme.colors.text }]}>
                    Fuel
                  </Text>
                  <Text style={[styles.detailValue, { color: theme.colors.text }]}>
                    {vehicle.fuelLevel}%
                  </Text>
                </View>

                <View style={styles.detailCell}>
                  <MaterialIcons
                    name="speed"
                    size={16}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.detailLabel, { color: theme.colors.text }]}>
                    Mileage
                  </Text>
                  <Text style={[styles.detailValue, { color: theme.colors.text }]}>
                    {vehicle.mileage} km
                  </Text>
                </View>
              </View>

              {/* Capacity Bar */}
              <View style={styles.capacitySection}>
                <Text style={[styles.capacityLabel, { color: theme.colors.text }]}>
                  Capacity: {vehicle.currentLoad}/{vehicle.capacity} units
                </Text>
                <View style={styles.capacityBar}>
                  <View
                    style={[
                      styles.capacityFill,
                      {
                        width: `${(vehicle.currentLoad / vehicle.capacity) * 100 || 0}%`,
                        backgroundColor: '#51cf66',
                      },
                    ]}
                  />
                </View>
              </View>

              {/* Location */}
              {vehicle.location && (
                <View style={styles.locationSection}>
                  <MaterialIcons
                    name="location-on"
                    size={14}
                    color={theme.colors.primary}
                  />
                  <Text style={[styles.locationText, { color: theme.colors.text }]}>
                    {vehicle.location}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          ))
        )}
      </ScrollView>

      {/* Vehicle Details Modal */}
      {selectedVehicle && (
        <Modal
          visible={modalVisible}
          animationType="slide"
          transparent={true}
          onRequestClose={() => {
            setModalVisible(false);
            setEditingField(null);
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
              <View style={styles.modalHeader}>
                <Text
                  style={[
                    styles.modalTitle,
                    { color: theme.colors.text },
                  ]}
                >
                  {selectedVehicle.vehicleNumber}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    setModalVisible(false);
                    setEditingField(null);
                  }}
                >
                  <MaterialIcons
                    name="close"
                    size={24}
                    color={theme.colors.text}
                  />
                </TouchableOpacity>
              </View>

              {/* Modal Content */}
              <ScrollView style={styles.modalBody}>
                {/* Status Section */}
                <View style={styles.section}>
                  <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>
                    Status
                  </Text>
                  <View style={styles.statusOptions}>
                    {vehicleStatuses.map((status) => (
                      <TouchableOpacity
                        key={status}
                        style={[
                          styles.statusOption,
                          {
                            backgroundColor:
                              selectedVehicle.status === status
                                ? getStatusColor(status)
                                : 'rgba(0,0,0,0.1)',
                          },
                        ]}
                        onPress={() => handleChangeStatus(status)}
                      >
                        <Text
                          style={[
                            styles.statusOptionText,
                            {
                              color:
                                selectedVehicle.status === status
                                  ? '#fff'
                                  : theme.colors.text,
                            },
                          ]}
                        >
                          {status}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>

                {/* Details Section */}
                <View style={styles.section}>
                  <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>
                    Details
                  </Text>

                  <View style={styles.detailItem}>
                    <Text style={[styles.label, { color: theme.colors.text }]}>
                      Driver
                    </Text>
                    <Text style={[styles.value, { color: theme.colors.text }]}>
                      {selectedVehicle.driver}
                    </Text>
                  </View>

                  <View style={styles.detailItem}>
                    <Text style={[styles.label, { color: theme.colors.text }]}>
                      Type
                    </Text>
                    <Text style={[styles.value, { color: theme.colors.text }]}>
                      {selectedVehicle.type}
                    </Text>
                  </View>

                  <View style={styles.detailItem}>
                    <Text style={[styles.label, { color: theme.colors.text }]}>
                      License Plate
                    </Text>
                    <Text style={[styles.value, { color: theme.colors.text }]}>
                      {selectedVehicle.licensePlate}
                    </Text>
                  </View>
                </View>

                {/* Maintenance Section */}
                <View style={styles.section}>
                  <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>
                    Maintenance
                  </Text>

                  <View style={styles.detailItem}>
                    <Text style={[styles.label, { color: theme.colors.text }]}>
                      Last Service
                    </Text>
                    <Text style={[styles.value, { color: theme.colors.text }]}>
                      {selectedVehicle.lastService
                        ? new Date(selectedVehicle.lastService).toLocaleDateString()
                        : 'Not recorded'}
                    </Text>
                  </View>

                  <View style={styles.detailItem}>
                    <Text style={[styles.label, { color: theme.colors.text }]}>
                      Next Service
                    </Text>
                    <Text style={[styles.value, { color: theme.colors.text }]}>
                      {selectedVehicle.nextService
                        ? new Date(selectedVehicle.nextService).toLocaleDateString()
                        : 'Not scheduled'}
                    </Text>
                  </View>
                </View>

                {/* Edit Fields Section */}
                <View style={styles.section}>
                  <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>
                    Update Values
                  </Text>

                  {editingField === 'mileage' ? (
                    <View style={styles.editContainer}>
                      <TextInput
                        style={[
                          styles.input,
                          { color: theme.colors.text, borderColor: theme.colors.primary },
                        ]}
                        placeholder="Enter mileage"
                        keyboardType="numeric"
                        value={editValue}
                        onChangeText={setEditValue}
                        placeholderTextColor={theme.colors.text}
                      />
                      <TouchableOpacity
                        style={[
                          styles.saveBtn,
                          { backgroundColor: theme.colors.primary },
                        ]}
                        onPress={() =>
                          handleUpdateField('mileage', parseInt(editValue))
                        }
                      >
                        <Text style={styles.saveBtnText}>Save</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <TouchableOpacity
                      style={styles.editBtn}
                      onPress={() => {
                        setEditingField('mileage');
                        setEditValue(String(selectedVehicle.mileage));
                      }}
                    >
                      <Text
                        style={[
                          styles.editBtnText,
                          { color: theme.colors.primary },
                        ]}
                      >
                        Edit Mileage: {selectedVehicle.mileage} km
                      </Text>
                    </TouchableOpacity>
                  )}

                  {editingField === 'fuelLevel' ? (
                    <View style={styles.editContainer}>
                      <TextInput
                        style={[
                          styles.input,
                          { color: theme.colors.text, borderColor: theme.colors.primary },
                        ]}
                        placeholder="Enter fuel level %"
                        keyboardType="numeric"
                        value={editValue}
                        onChangeText={setEditValue}
                        maxLength={3}
                        placeholderTextColor={theme.colors.text}
                      />
                      <TouchableOpacity
                        style={[
                          styles.saveBtn,
                          { backgroundColor: theme.colors.primary },
                        ]}
                        onPress={() =>
                          handleUpdateField('fuelLevel', parseInt(editValue))
                        }
                      >
                        <Text style={styles.saveBtnText}>Save</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <TouchableOpacity
                      style={styles.editBtn}
                      onPress={() => {
                        setEditingField('fuelLevel');
                        setEditValue(String(selectedVehicle.fuelLevel));
                      }}
                    >
                      <Text
                        style={[
                          styles.editBtnText,
                          { color: theme.colors.primary },
                        ]}
                      >
                        Edit Fuel Level: {selectedVehicle.fuelLevel}%
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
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
  vehicleCard: {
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
  vehicleNumber: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },
  licensePlate: {
    fontSize: 12,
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
  detailsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 12,
    gap: 8,
  },
  detailCell: {
    flex: 1,
    minWidth: '45%',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 8,
    backgroundColor: 'rgba(0,0,0,0.02)',
  },
  detailLabel: {
    fontSize: 10,
    marginTop: 4,
  },
  detailValue: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  capacitySection: {
    marginBottom: 12,
  },
  capacityLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
  },
  capacityBar: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(0,0,0,0.1)',
    overflow: 'hidden',
  },
  capacityFill: {
    height: '100%',
  },
  locationSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  locationText: {
    fontSize: 11,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalContent: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '90%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0,0,0,0.1)',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  modalBody: {
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  section: {
    marginBottom: 20,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 12,
  },
  statusOptions: {
    flexDirection: 'row',
    gap: 8,
  },
  statusOption: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  statusOptionText: {
    fontSize: 12,
    fontWeight: '600',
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
  editContainer: {
    flexDirection: 'row',
    gap: 8,
    marginVertical: 8,
  },
  input: {
    flex: 1,
    borderWidth: 1.5,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
  },
  saveBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    justifyContent: 'center',
  },
  saveBtnText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
  },
  editBtn: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: 'rgba(0,0,0,0.05)',
    marginVertical: 8,
  },
  editBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
