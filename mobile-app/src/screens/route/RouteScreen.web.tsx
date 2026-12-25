import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../../services/api';
import { deviceService } from '../../services/device';
import { ErrorState, InlineErrorBanner } from '../../components/feedback/ErrorState';
import { withOptimisticRollback } from '../../utils/optimistic';
import { themed, tone } from '../../theme';

const PAGE_SIZE = 60;

// Web-compatible Map placeholder
const MapView = (props: any) => (
  <View style={[props.style, { backgroundColor: tone.raised, alignItems: 'center', justifyContent: 'center' }]}>
    <Ionicons name="map-outline" size={40} color={tone.textFaint} />
    <Text style={{ color: tone.textMuted, marginTop: 8 }}>Maps are available on native mobile only</Text>
  </View>
);

interface RouteStop {
  id: string;
  planId: string;
  customerId: string;
  customerName: string;
  address: string;
  beatName: string;
  dayOfWeek: string;
  sequence: number;
  status: 'PENDING' | 'IN_PROGRESS' | 'VISITED';
  latitude: number | null;
  longitude: number | null;
  geofenceRadius: number;
  visitId?: string;
}

function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number) {
  const toRadians = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusMeters = 6371000;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusMeters * c;
}

export default function RouteScreen() {
  const [stops, setStops] = useState<RouteStop[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'list' | 'map'>('list');
  const [savingSequence, setSavingSequence] = useState(false);
  const [processingStopId, setProcessingStopId] = useState<string | null>(null);
  const [screenError, setScreenError] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const mapPlansToStops = (plans: any[]): RouteStop[] => {
    const mapped = plans.flatMap((plan: any, planIndex: number) => {
      const beatName = plan.plan_name || `Beat ${planIndex + 1}`;
      const customerStops = Array.isArray(plan.customer_stops) ? plan.customer_stops : [];
      return customerStops.map((stop: any, stopIndex: number) => ({
        id: stop.id || `${plan.id}-${stop.customer_id || stopIndex}`,
        planId: plan.id,
        customerId: stop.customer_id,
        customerName: stop.customer_name || 'Unknown Customer',
        address: stop.address || 'Address unavailable',
        beatName,
        dayOfWeek: stop.day_of_week || 'MONDAY',
        sequence: Number(stop.visit_order || stopIndex + 1),
        status: 'PENDING' as const,
        latitude: stop.latitude == null ? null : Number(stop.latitude),
        longitude: stop.longitude == null ? null : Number(stop.longitude),
        geofenceRadius: Number(stop.geofence_radius || 100),
      }));
    });

    return mapped.sort((a, b) => a.sequence - b.sequence);
  };

  const mapMobileStops = (mobileStops: any[]): RouteStop[] => (
    mobileStops.map((stop: any, index: number) => ({
      id: stop.id || `${stop.beatPlanId || stop.planId}-${stop.customerId || index}`,
      planId: stop.beatPlanId || stop.planId,
      customerId: stop.customerId,
      customerName: stop.customer?.name || stop.customerName || 'Unknown Customer',
      address: stop.customer?.address || stop.customer?.officeAddress || stop.address || 'Address unavailable',
      beatName: stop.beatPlanName || stop.beatName || 'Today Route',
      dayOfWeek: stop.dayOfWeek || 'MONDAY',
      sequence: Number(stop.sequence || index + 1),
      status: stop.status || 'PENDING',
      visitId: stop.visitId,
      latitude: stop.customer?.latitude == null ? null : Number(stop.customer.latitude),
      longitude: stop.customer?.longitude == null ? null : Number(stop.customer.longitude),
      geofenceRadius: Number(stop.customer?.geofenceRadius || stop.geofenceRadius || 100),
    })).sort((a, b) => a.sequence - b.sequence)
  );

  const loadRoutes = async () => {
    try {
      setScreenError(null);
      const response = await apiClient.getTodayRoutePlans();
      if (Array.isArray(response?.stops)) setStops(mapMobileStops(response.stops));
      else setStops(mapPlansToStops((response?.data || response || []) as any[]));
    } catch (error) {
      console.error('Failed to load route plan', error);
      setStops([]);
      setScreenError('Failed to load route data. Please retry.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadRoutes().catch(console.error);
  }, []);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadRoutes();
  };

  const sortedStops = useMemo(() => {
    return [...stops].sort((a, b) => a.sequence - b.sequence);
  }, [stops]);

  const visibleStops = useMemo(
    () => sortedStops.slice(0, visibleCount),
    [sortedStops, visibleCount]
  );

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [stops.length]);

  const summary = useMemo(() => {
    const total = sortedStops.length;
    const visited = sortedStops.filter((visit) => visit.status === 'VISITED').length;
    const inProgress = sortedStops.filter((visit) => visit.status === 'IN_PROGRESS').length;
    const pending = total - visited - inProgress;
    return { total, visited, inProgress, pending };
  }, [sortedStops]);

  const getStatusColor = (status: RouteStop['status']) => {
    if (status === 'VISITED') return tone.success;
    if (status === 'IN_PROGRESS') return tone.accent;
    return tone.warning;
  };

  const getStatusBackground = (status: RouteStop['status']) => {
    if (status === 'VISITED') return tone.successSoft;
    if (status === 'IN_PROGRESS') return tone.accentSoft;
    return tone.warningSoft;
  };

  const swapStopSequence = (stopId: string, direction: 'up' | 'down') => {
    const ordered = [...sortedStops];
    const index = ordered.findIndex((stop) => stop.id === stopId);
    if (index < 0) return;

    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= ordered.length) return;

    const current = ordered[index];
    const target = ordered[targetIndex];
    const currentSequence = current.sequence;
    current.sequence = target.sequence;
    target.sequence = currentSequence;

    setStops([...ordered]);
  };

  const saveStopSequencing = async () => {
    const previousStops = [...stops];
    try {
      setSavingSequence(true);
      const byPlan = new Map<string, RouteStop[]>();
      sortedStops.forEach((stop, idx) => {
        stop.sequence = idx + 1;
        const list = byPlan.get(stop.planId) || [];
        list.push(stop);
        byPlan.set(stop.planId, list);
      });

      for (const [planId, planStops] of byPlan.entries()) {
        await apiClient.resequenceJourneyPlan(
          planId,
          planStops.map((stop) => ({
            customerId: stop.customerId,
            dayOfWeek: stop.dayOfWeek,
            sequence: stop.sequence,
          }))
        );
      }

      window.alert('Stop sequencing has been updated.');
      setStops([...sortedStops]);
    } catch (error: any) {
      console.error('Failed to save sequence:', error);
      setStops(previousStops);
      window.alert(error?.message || 'Failed to save stop sequence');
    } finally {
      setSavingSequence(false);
    }
  };

  const validateGpsForStop = async (stop: RouteStop) => {
    const location = await deviceService.getSecureLocation();
    if (location.isMocked || location.requiresSecondaryAuth) {
      throw new Error('Mock location detected. Action blocked.');
    }

    if (stop.latitude == null || stop.longitude == null) {
      return { latitude: location.latitude, longitude: location.longitude, distance: null };
    }

    const distance = distanceMeters(
      location.latitude,
      location.longitude,
      stop.latitude,
      stop.longitude
    );

    if (distance > stop.geofenceRadius) {
      throw new Error(
        `You are ${Math.round(distance)}m away. Move within ${stop.geofenceRadius}m to continue.`
      );
    }

    return { latitude: location.latitude, longitude: location.longitude, distance };
  };

  const handleCheckIn = async (stop: RouteStop) => {
    try {
      setProcessingStopId(stop.id);
      const { latitude, longitude } = await validateGpsForStop(stop);
      const previousStops = [...stops];

      await withOptimisticRollback({
        applyOptimistic: () => {
          setStops((prev) =>
            prev.map((s) => (s.id === stop.id ? { ...s, status: 'IN_PROGRESS' } : s))
          );
        },
        rollback: () => setStops(previousStops),
        commit: (response: any) => {
          const visitId = response?.id || response?.data?.id;
          setStops((prev) =>
            prev.map((s) => (s.id === stop.id ? { ...s, status: 'IN_PROGRESS', visitId } : s))
          );
        },
        action: () =>
          apiClient.visitCheckIn({
            customerId: stop.customerId,
            latitude,
            longitude,
          }),
      });
    } catch (error: any) {
      window.alert(error?.message || 'Unable to check in');
    } finally {
      setProcessingStopId(null);
    }
  };

  const handleCheckOut = async (stop: RouteStop) => {
    try {
      if (!stop.visitId) {
        window.alert('No active visit found for this stop.');
        return;
      }

      setProcessingStopId(stop.id);
      const { latitude, longitude } = await validateGpsForStop(stop);
      const previousStops = [...stops];

      await withOptimisticRollback({
        applyOptimistic: () => {
          setStops((prev) =>
            prev.map((s) => (s.id === stop.id ? { ...s, status: 'VISITED', visitId: undefined } : s))
          );
        },
        rollback: () => setStops(previousStops),
        action: () =>
          apiClient.visitCheckOut({
            visitId: stop.visitId as string,
            latitude,
            longitude,
          }),
      });
    } catch (error: any) {
      window.alert(error?.message || 'Unable to check out');
    } finally {
      setProcessingStopId(null);
    }
  };

  const onLoadMore = () => {
    if (visibleCount >= sortedStops.length) return;
    setVisibleCount((count) => Math.min(count + PAGE_SIZE, sortedStops.length));
  };

  if (loading && screenError) {
    return (
      <SafeAreaView style={styles.container}>
        <ErrorState message={screenError} onRetry={loadRoutes} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Route Module (Web)</Text>
        <TouchableOpacity onPress={onRefresh} disabled={refreshing || loading}>
          <Ionicons
            name={refreshing || loading ? 'refresh-circle' : 'sync-outline'}
            size={24}
            color={tone.accent}
          />
        </TouchableOpacity>
      </View>
      {screenError ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
          <InlineErrorBanner message={screenError} onRetry={loadRoutes} />
        </View>
      ) : null}

      <View style={styles.summaryRow}>
        <Text style={styles.summaryText}>{summary.total} stops</Text>
        <Text style={styles.summaryText}>{summary.inProgress} active</Text>
        <Text style={styles.summaryText}>{summary.visited} visited</Text>
        <Text style={styles.summaryText}>{summary.pending} pending</Text>
      </View>

      <View style={styles.modeRow}>
        <TouchableOpacity
          style={[styles.modeBtn, viewMode === 'list' && styles.modeBtnActive]}
          onPress={() => setViewMode('list')}
        >
          <Text style={[styles.modeBtnText, viewMode === 'list' && styles.modeBtnTextActive]}>
            List
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.modeBtn, viewMode === 'map' && styles.modeBtnActive]}
          onPress={() => setViewMode('map')}
        >
          <Text style={[styles.modeBtnText, viewMode === 'map' && styles.modeBtnTextActive]}>
            Map
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.saveBtn, savingSequence && styles.saveBtnDisabled]}
          disabled={savingSequence}
          onPress={saveStopSequencing}
        >
          <Text style={styles.saveBtnText}>{savingSequence ? 'Saving...' : 'Save Sequence'}</Text>
        </TouchableOpacity>
      </View>

      {viewMode === 'map' ? (
        <MapView style={styles.map} />
      ) : (
        <FlatList
          data={visibleStops}
          keyExtractor={(item) => item.id}
          getItemLayout={(_, index) => ({ length: 120, offset: 120 * index, index })}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          initialNumToRender={14}
          maxToRenderPerBatch={14}
          windowSize={7}
          removeClippedSubviews
          onEndReachedThreshold={0.5}
          onEndReached={onLoadMore}
          renderItem={({ item, index }) => (
            <View style={styles.routeCard}>
              <View style={styles.sequenceWrap}>
                <Text style={styles.sequence}>{item.sequence}</Text>
              </View>
              <View style={styles.routeInfo}>
                <Text style={styles.customer}>{item.customerName}</Text>
                <Text style={styles.address}>{item.address}</Text>
                <Text style={styles.beat}>{item.beatName}</Text>
                <View style={styles.actionsRow}>
                  <TouchableOpacity
                    onPress={() => swapStopSequence(item.id, 'up')}
                    disabled={index === 0}
                    style={[styles.iconBtn, index === 0 && styles.iconBtnDisabled]}
                  >
                    <Ionicons name="arrow-up-outline" size={16} color={tone.accent} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => swapStopSequence(item.id, 'down')}
                    disabled={index === sortedStops.length - 1}
                    style={[
                      styles.iconBtn,
                      index === sortedStops.length - 1 && styles.iconBtnDisabled,
                    ]}
                  >
                    <Ionicons name="arrow-down-outline" size={16} color={tone.accent} />
                  </TouchableOpacity>
                  {item.status === 'PENDING' ? (
                    <TouchableOpacity
                      style={styles.checkInBtn}
                      onPress={() => handleCheckIn(item)}
                      disabled={processingStopId === item.id}
                    >
                      <Text style={styles.checkBtnText}>Check In</Text>
                    </TouchableOpacity>
                  ) : item.status === 'IN_PROGRESS' ? (
                    <TouchableOpacity
                      style={styles.checkOutBtn}
                      onPress={() => handleCheckOut(item)}
                      disabled={processingStopId === item.id}
                    >
                      <Text style={styles.checkBtnText}>Check Out</Text>
                    </TouchableOpacity>
                  ) : (
                    <View style={styles.doneBadge}>
                      <Text style={styles.doneText}>Done</Text>
                    </View>
                  )}
                </View>
              </View>
              <View style={[styles.status, { backgroundColor: getStatusBackground(item.status) }]}>
                <Text style={[styles.statusText, { color: getStatusColor(item.status) }]}>
                  {item.status}
                </Text>
              </View>
            </View>
          )}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Ionicons name="map-outline" size={30} color={tone.textFaint} />
              <Text style={styles.subtext}>No route stops available for today</Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 16,
    backgroundColor: tone.surface,
    borderBottomWidth: 1,
    borderBottomColor: tone.border,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: { color: tone.text, fontSize: 24, fontWeight: 'bold' },
  summaryRow: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  summaryText: { color: tone.textMuted, fontSize: 12, fontWeight: '600' },
  modeRow: {
    paddingHorizontal: 16,
    paddingBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: tone.accentBorder,
    borderRadius: 6,
    backgroundColor: tone.accentSoft,
  },
  modeBtnActive: {
    backgroundColor: tone.accent,
    borderColor: tone.accent,
  },
  modeBtnText: { color: tone.accent, fontWeight: '600', fontSize: 12 },
  modeBtnTextActive: { color: tone.onAccent },
  saveBtn: {
    marginLeft: 'auto',
    backgroundColor: tone.success,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  saveBtnDisabled: { opacity: 0.6 },
  saveBtnText: { color: tone.onAccent, fontSize: 12, fontWeight: '700' },
  map: { flex: 1, margin: 12, borderRadius: 8 },
  list: { paddingHorizontal: 16, paddingVertical: 8 },
  routeCard: {
    backgroundColor: tone.surface,
    borderRadius: 8,
    padding: 12,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  sequenceWrap: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: tone.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sequence: { color: tone.accent, fontWeight: '700', fontSize: 12 },
  routeInfo: { flex: 1, marginLeft: 10 },
  customer: { color: tone.text, fontSize: 14, fontWeight: '600' },
  address: { color: tone.textMuted, fontSize: 12, marginTop: 2 },
  beat: { color: tone.textFaint, fontSize: 11, marginTop: 2 },
  status: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, marginLeft: 8 },
  statusText: { fontSize: 11, fontWeight: '700' },
  emptyWrap: { paddingVertical: 30, alignItems: 'center', gap: 8, justifyContent: 'center', flex: 1 },
  subtext: { fontSize: 14, color: tone.textMuted },
  actionsRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  iconBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: tone.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tone.accentSoft,
  },
  iconBtnDisabled: { opacity: 0.35 },
  checkInBtn: {
    backgroundColor: tone.accent,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  checkOutBtn: {
    backgroundColor: tone.warning,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  checkBtnText: { color: tone.onAccent, fontWeight: '700', fontSize: 11 },
  doneBadge: {
    backgroundColor: tone.successSoft,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
  },
  doneText: { color: tone.success, fontWeight: '700', fontSize: 11 },
}));
