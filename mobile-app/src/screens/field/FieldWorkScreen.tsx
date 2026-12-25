/**
 * Visit tools for one customer (competitor coverage, 2026-12-24): fill surveys/audits and check the assets placed at the outlet
 * (coolers, racks, POSM), raise an asset service request. Works offline: everything is queued and synchronised later.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import { deviceService } from '../../services/device';
import {
  FieldAsset, FieldKit, ShelfLine, Survey, assetsForCustomer, keepPhoto, loadFieldKit, queueAssetVerification, queueCustomerContact,
  queueServiceRequest, queueShelfAudit, queueSurveyResponse, shareOfShelf, surveysForCustomer, validateSurveyAnswers,
} from '../../services/fieldKit';
import { moduleOn, useLicensedModules } from '../../services/licensedModules';
import { aiReady, analyzeShelf, confirmShelf } from '../../services/aiAssist';
import { productsAPI } from '../../services/api';
import { themed, tone } from '../../theme';

const CONDITIONS = ['GOOD', 'DAMAGED', 'NOT_WORKING', 'MISSING'] as const;

async function tryLocation() {
  try { return await Promise.race([deviceService.getCurrentLocation(), new Promise<null>((r) => setTimeout(() => r(null), 5000))]); } catch { return null; }
}
async function takePhoto(): Promise<string | null> {
  try {
    const shot = await deviceService.capturePhoto({ quality: 0.6 } as any);
    return shot?.uri ? keepPhoto(shot.uri) : null;
  } catch (e: any) {
    Alert.alert('Camera', e?.message || 'The camera is not available');
    return null;
  }
}

export default function FieldWorkScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const customer = route.params?.customer || {};
  const customerId: string = customer.serverId || customer.server_id || customer.id;
  const [kit, setKit] = useState<FieldKit | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'surveys' | 'assets' | 'shelf' | 'contacts'>('surveys');
  const licensed = useLicensedModules();
  // AI shelf counting (online, licensed, configured): pre-fills facings from a photo; the merchandiser checks and saves
  const [aiShelf, setAiShelf] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiAnalysis, setAiAnalysis] = useState<{ id: string; competitorFacings: number | null } | null>(null);
  useEffect(() => { aiReady('SHELF_RECOGNITION').then(setAiShelf).catch(() => setAiShelf(false)); }, []);
  const countFromPhoto = async () => {
    const uri = await takePhoto();
    if (!uri) return;
    setAiBusy(true);
    try {
      const r = await analyzeShelf(uri);
      const found = r.products.filter((p) => p.productId);
      setShelf((ls) => {
        const next = [...ls];
        for (const p of found) {
          const i = next.findIndex((l) => l.productId === p.productId);
          if (i >= 0) next[i] = { ...next[i], facingCount: p.facings };
          else next.push({ productId: p.productId as string, name: p.productName || p.asSeen || '', facingCount: p.facings, stockCount: 0, nearExpiryQty: null, expiryDate: '' });
        }
        return next;
      });
      if (r.competitorFacings !== null && r.competitorFacings !== undefined) setCompetitorFacings(String(r.competitorFacings));
      setAiAnalysis({ id: r.analysisId, competitorFacings: r.competitorFacings });
      const missed = r.products.length - found.length;
      Alert.alert('AI shelf count', `${found.length} product(s) counted${missed ? `, ${missed} not recognised` : ''}. Check every number before saving.`);
    } catch (e: any) {
      Alert.alert('AI shelf count', e?.message || 'The AI assistant is not available');
    } finally { setAiBusy(false); }
  };
  // tabs of licensed modules only (surveys/assets: SURVEYS_ASSETS, shelf: MERCHANDISING); contacts are core
  const tabs = useMemo(() => (['surveys', 'assets', 'shelf', 'contacts'] as const).filter((k) => (k === 'shelf' ? moduleOn(licensed, 'MERCHANDISING') : k === 'contacts' ? true : moduleOn(licensed, 'SURVEYS_ASSETS'))), [licensed]);
  useEffect(() => { if (!tabs.includes(tab)) setTab(tabs[0]); }, [tabs, tab]);
  const [products, setProducts] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [shelf, setShelf] = useState<ShelfLine[]>([]);
  const [competitorFacings, setCompetitorFacings] = useState('');
  const [contact, setContact] = useState({ name: '', role: '', phone: '', email: '', isBuyer: false });
  const [openSurvey, setOpenSurvey] = useState<Survey | null>(null);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [openAsset, setOpenAsset] = useState<FieldAsset | null>(null);
  const [check, setCheck] = useState({ present: true, condition: 'GOOD', purity: '', notes: '', photo: '' as string });
  const [issue, setIssue] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const r = await loadFieldKit();
    setKit(r.kit); setFromCache(r.fromCache); setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  useEffect(() => { if (tab === 'shelf' && !products.length) productsAPI.getAll().then((p: any) => setProducts(Array.isArray(p) ? p : [])).catch(() => undefined); }, [tab, products.length]);
  const contacts = useMemo(() => ((kit as any)?.contacts || []).filter((c: any) => c.customerId === customerId), [kit, customerId]);
  const deliveryWindow = (kit as any)?.deliveryWindows?.[customerId];
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return products.filter((p) => `${p.name} ${p.sku || ''} ${p.barcode || ''}`.toLowerCase().includes(q) && !shelf.some((l) => l.productId === (p.serverId || p.server_id || p.id))).slice(0, 8);
  }, [search, products, shelf]);
  const setLine = (i: number, patch: Partial<ShelfLine>) => setShelf((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const submitShelf = async () => {
    if (!shelf.length) { Alert.alert('Shelf audit', 'Add at least one product.'); return; }
    for (const l of shelf) {
      if ((l.nearExpiryQty || 0) > l.stockCount) { Alert.alert('Shelf audit', `${l.name}: near-expiry quantity cannot be more than the stock.`); return; }
      if (l.expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(l.expiryDate)) { Alert.alert('Shelf audit', `${l.name}: expiry date must be YYYY-MM-DD.`); return; }
    }
    setSaving(true);
    try {
      const comp = competitorFacings.trim() === '' ? null : Math.max(0, Math.round(Number(competitorFacings) || 0));
      await queueShelfAudit({ customerId, competitorFacings: comp, lines: shelf });
      // the saved (checked) counts confirm the AI suggestion, corrected or not
      if (aiAnalysis) { confirmShelf(aiAnalysis.id, shelf.map((l) => ({ productId: l.productId, facings: l.facingCount })), comp); setAiAnalysis(null); }
      const sos = shareOfShelf(shelf, comp);
      setShelf([]); setCompetitorFacings('');
      Alert.alert('Saved', `Shelf audit saved${sos !== null ? `; share of shelf ${sos}%` : ''}. It will sync automatically.`);
    } catch (e: any) { Alert.alert('Not saved', e?.message || 'Could not save the audit'); } finally { setSaving(false); }
  };
  const submitContact = async () => {
    if (!contact.name.trim()) { Alert.alert('Contact', 'Enter a name.'); return; }
    setSaving(true);
    try {
      await queueCustomerContact({ customerId, name: contact.name.trim(), role: contact.role.trim() || undefined, phone: contact.phone.trim() || undefined, email: contact.email.trim() || undefined, isBuyer: contact.isBuyer });
      setContact({ name: '', role: '', phone: '', email: '', isBuyer: false });
      Alert.alert('Saved', 'The contact will sync automatically.');
    } catch (e: any) { Alert.alert('Not saved', e?.message || 'Could not save the contact'); } finally { setSaving(false); }
  };

  const surveys = useMemo(() => surveysForCustomer(kit, customerId), [kit, customerId]);
  const assets = useMemo(() => assetsForCustomer(kit, customerId), [kit, customerId]);

  const startSurvey = (s: Survey) => { setOpenSurvey(s); setAnswers({}); setPhotos({}); setErrors({}); };
  const submitSurvey = async () => {
    if (!openSurvey) return;
    const errs = validateSurveyAnswers(openSurvey, answers, photos);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      await queueSurveyResponse({ survey: openSurvey, customerId, answers, photos, location: await tryLocation() });
      setOpenSurvey(null);
      Alert.alert('Saved', 'The survey is saved and will sync automatically.');
    } catch (e: any) { Alert.alert('Not saved', e?.message || 'Could not save the survey'); } finally { setSaving(false); }
  };

  const startCheck = (a: FieldAsset) => { setOpenAsset(a); setCheck({ present: true, condition: 'GOOD', purity: '', notes: '', photo: '' }); setIssue(''); };
  const submitCheck = async () => {
    if (!openAsset) return;
    const purity = check.purity.trim() === '' ? null : Number(check.purity);
    if (purity !== null && (!Number.isInteger(purity) || purity < 0 || purity > 100)) { Alert.alert('Purity', 'Enter a whole number from 0 to 100'); return; }
    setSaving(true);
    try {
      await queueAssetVerification({ asset: openAsset, customerId, present: check.present && check.condition !== 'MISSING', condition: check.condition, purityPercent: purity, notes: check.notes, photoUri: check.photo || null, location: await tryLocation() });
      if (issue.trim()) await queueServiceRequest({ asset: openAsset, issue: issue.trim(), priority: check.condition === 'NOT_WORKING' ? 'HIGH' : 'NORMAL' });
      setOpenAsset(null);
      Alert.alert('Saved', issue.trim() ? 'Asset check and service request saved; they will sync automatically.' : 'Asset check saved; it will sync automatically.');
    } catch (e: any) { Alert.alert('Not saved', e?.message || 'Could not save the asset check'); } finally { setSaving(false); }
  };

  const renderQuestion = (q: Survey['questions'][number]) => {
    const v = answers[q.id];
    const set = (val: any) => setAnswers((a) => ({ ...a, [q.id]: val }));
    let input: React.ReactNode = null;
    switch (q.kind) {
      case 'TEXT': input = <TextInput style={styles.input} value={v ?? ''} onChangeText={set} multiline maxLength={2000} />; break;
      case 'NUMBER': input = <TextInput style={styles.input} value={v === undefined ? '' : String(v)} onChangeText={set} keyboardType="decimal-pad" />; break;
      case 'YES_NO': input = (
        <View style={styles.row}>{[true, false].map((b) => (
          <TouchableOpacity key={String(b)} style={[styles.chip, v === b && styles.chipOn]} onPress={() => set(b)}><Text style={[styles.chipText, v === b && styles.chipTextOn]}>{b ? 'Yes' : 'No'}</Text></TouchableOpacity>
        ))}</View>); break;
      case 'RATING': input = (
        <View style={styles.row}>{[1, 2, 3, 4, 5].map((n) => (
          <TouchableOpacity key={n} style={[styles.chip, v === n && styles.chipOn]} onPress={() => set(n)}><Text style={[styles.chipText, v === n && styles.chipTextOn]}>{n}</Text></TouchableOpacity>
        ))}</View>); break;
      case 'SINGLE_CHOICE': input = (
        <View style={styles.wrap}>{(q.options || []).map((o) => (
          <TouchableOpacity key={o} style={[styles.chip, v === o && styles.chipOn]} onPress={() => set(o)}><Text style={[styles.chipText, v === o && styles.chipTextOn]}>{o}</Text></TouchableOpacity>
        ))}</View>); break;
      case 'MULTI_CHOICE': {
        const list: string[] = Array.isArray(v) ? v : [];
        input = (<View style={styles.wrap}>{(q.options || []).map((o) => {
          const on = list.includes(o);
          return <TouchableOpacity key={o} style={[styles.chip, on && styles.chipOn]} onPress={() => set(on ? list.filter((x) => x !== o) : [...list, o])}><Text style={[styles.chipText, on && styles.chipTextOn]}>{o}</Text></TouchableOpacity>;
        })}</View>);
        break;
      }
      case 'PHOTO': input = (
        <TouchableOpacity style={styles.photoButton} onPress={async () => { const uri = await takePhoto(); if (uri) setPhotos((p) => ({ ...p, [q.id]: uri })); }}>
          <Ionicons name={photos[q.id] ? 'checkmark-circle' : 'camera-outline'} size={20} color={tone.accent} />
          <Text style={styles.photoText}>{photos[q.id] ? 'Photo taken (tap to retake)' : 'Take photo'}</Text>
        </TouchableOpacity>); break;
      default: input = null;
    }
    return (
      <View key={q.id} style={styles.question}>
        <Text style={styles.prompt}>{q.position}. {q.prompt}{q.required ? ' *' : ''}</Text>
        {input}
        {errors[q.id] ? <Text style={styles.error}>{errors[q.id]}</Text> : null}
      </View>
    );
  };

  if (loading) return <View style={styles.center}><ActivityIndicator size="large" color={tone.accent} /></View>;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => (openSurvey ? setOpenSurvey(null) : openAsset ? setOpenAsset(null) : navigation.goBack())}><Ionicons name="arrow-back" size={24} color={tone.onHeader} /></TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={styles.title}>{openSurvey ? openSurvey.title : openAsset ? `${openAsset.assetCode} · ${openAsset.name}` : 'Visit tools'}</Text>
          <Text style={styles.subtitle}>{customer.name || ''}{fromCache ? ' · offline copy' : ''}</Text>
        </View>
      </View>

      {!openSurvey && !openAsset && (
        <View style={styles.tabs}>
          {tabs.map((k) => (
            <TouchableOpacity key={k} style={[styles.tab, tab === k && styles.tabOn]} onPress={() => setTab(k)}>
              <Text style={[styles.tabText, tab === k && styles.tabTextOn]}>{k === 'surveys' ? `Surveys ${surveys.length}` : k === 'assets' ? `Assets ${assets.length}` : k === 'shelf' ? 'Shelf' : 'Contacts'}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {!kit && <Text style={styles.empty}>Connect once to download surveys and assets; they are then available offline.</Text>}

        {!openSurvey && !openAsset && tab === 'surveys' && surveys.map((s) => (
          <TouchableOpacity key={s.id} style={styles.card} onPress={() => startSurvey(s)} testID={`survey-${s.id}`}>
            <Ionicons name="clipboard-outline" size={22} color={tone.accent} />
            <View style={{ flex: 1, marginLeft: 10 }}><Text style={styles.cardTitle}>{s.title}</Text><Text style={styles.cardCopy}>{s.questions.length} questions{s.description ? ` · ${s.description}` : ''}</Text></View>
            <Ionicons name="chevron-forward" size={18} color={tone.textFaint} />
          </TouchableOpacity>
        ))}
        {!openSurvey && !openAsset && tab === 'surveys' && kit && !surveys.length && <Text style={styles.empty}>No surveys apply to this customer.</Text>}

        {!openSurvey && !openAsset && tab === 'assets' && assets.map((a) => (
          <TouchableOpacity key={a.id} style={styles.card} onPress={() => startCheck(a)} testID={`asset-${a.id}`}>
            <Ionicons name="cube-outline" size={22} color={tone.accent} />
            <View style={{ flex: 1, marginLeft: 10 }}><Text style={styles.cardTitle}>{a.assetCode} · {a.name}</Text><Text style={styles.cardCopy}>{a.type}{a.serialNumber ? ` · S/N ${a.serialNumber}` : ''}</Text></View>
            <Ionicons name="chevron-forward" size={18} color={tone.textFaint} />
          </TouchableOpacity>
        ))}
        {!openSurvey && !openAsset && tab === 'assets' && kit && !assets.length && <Text style={styles.empty}>No assets are placed at this customer.</Text>}

        {!openSurvey && !openAsset && tab === 'shelf' && (<>
          {aiShelf && (
            <TouchableOpacity style={[styles.question, { borderColor: tone.special, borderWidth: 1 }]} onPress={countFromPhoto} disabled={aiBusy} testID="ai-shelf-count">
              <Text style={[styles.prompt, { color: tone.special }]}>{aiBusy ? 'Counting…' : 'Count facings from a photo (AI)'}</Text>
              <Text style={styles.cardCopy}>AI suggests the counts; you check them before saving.</Text>
            </TouchableOpacity>
          )}
          <View style={styles.question}>
            <Text style={styles.prompt}>Add products found on the shelf</Text>
            <TextInput style={styles.input} value={search} onChangeText={setSearch} placeholder="Search product, SKU or barcode" />
            {matches.map((p) => (
              <TouchableOpacity key={p.id} style={styles.match} onPress={() => { setShelf((ls) => [...ls, { productId: p.serverId || p.server_id || p.id, name: p.name, facingCount: 0, stockCount: 0, price: Number(p.price || 0), nearExpiryQty: null, expiryDate: '' }]); setSearch(''); }}>
                <Text style={styles.cardTitle}>{p.name}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {shelf.map((l, i) => (
            <View key={l.productId} style={styles.question}>
              <View style={styles.rowBetween}><Text style={styles.prompt}>{l.name}</Text><TouchableOpacity onPress={() => setShelf((ls) => ls.filter((_, j) => j !== i))}><Ionicons name="close" size={20} color={tone.textMuted} /></TouchableOpacity></View>
              <View style={styles.row}>
                <TextInput style={[styles.input, styles.flex]} keyboardType="number-pad" placeholder="Facings" value={l.facingCount ? String(l.facingCount) : ''} onChangeText={(v) => setLine(i, { facingCount: Math.max(0, parseInt(v || '0', 10) || 0) })} />
                <TextInput style={[styles.input, styles.flex]} keyboardType="number-pad" placeholder="Stock" value={l.stockCount ? String(l.stockCount) : ''} onChangeText={(v) => setLine(i, { stockCount: Math.max(0, parseInt(v || '0', 10) || 0) })} />
              </View>
              <View style={[styles.row, { marginTop: 8 }]}>
                <TextInput style={[styles.input, styles.flex]} keyboardType="number-pad" placeholder="Near expiry qty" value={l.nearExpiryQty ? String(l.nearExpiryQty) : ''} onChangeText={(v) => setLine(i, { nearExpiryQty: v ? Math.max(0, parseInt(v, 10) || 0) : null })} />
                <TextInput style={[styles.input, styles.flex]} placeholder="Expiry YYYY-MM-DD" value={l.expiryDate || ''} onChangeText={(v) => setLine(i, { expiryDate: v.trim() })} />
              </View>
            </View>
          ))}
          <View style={styles.question}>
            <Text style={styles.prompt}>Competitor facings in this category</Text>
            <TextInput style={styles.input} keyboardType="number-pad" value={competitorFacings} onChangeText={setCompetitorFacings} placeholder="e.g. 24" />
            {shareOfShelf(shelf, competitorFacings.trim() === '' ? null : Number(competitorFacings) || 0) !== null && (
              <Text style={styles.cardCopy}>Share of shelf: {shareOfShelf(shelf, Number(competitorFacings) || 0)}%</Text>
            )}
          </View>
          <TouchableOpacity style={styles.primary} onPress={submitShelf} disabled={saving}>{saving ? <ActivityIndicator color={tone.onAccent} /> : <Text style={styles.primaryText}>Save shelf audit</Text>}</TouchableOpacity>
        </>)}

        {!openSurvey && !openAsset && tab === 'contacts' && (<>
          {deliveryWindow && (
            <View style={styles.question}>
              <Text style={styles.prompt}>Delivery window</Text>
              <Text style={styles.cardCopy}>{deliveryWindow.from && deliveryWindow.to ? `${deliveryWindow.from} to ${deliveryWindow.to}` : 'Any time'}{deliveryWindow.days ? ` · ${deliveryWindow.days.split(',').join(', ')}` : ''}</Text>
            </View>
          )}
          {contacts.map((c: any) => (
            <View key={c.id} style={styles.card}>
              <Ionicons name={c.isBuyer ? 'cart-outline' : 'person-outline'} size={22} color={tone.accent} />
              <View style={{ flex: 1, marginLeft: 10 }}>
                <Text style={styles.cardTitle}>{c.name}{c.isPrimary ? ' · primary' : ''}{c.isBuyer ? ' · buyer' : ''}</Text>
                <Text style={styles.cardCopy}>{[c.role, c.phone, c.email].filter(Boolean).join(' · ')}</Text>
              </View>
            </View>
          ))}
          {kit && !contacts.length && <Text style={styles.empty}>No contacts recorded for this customer.</Text>}
          <View style={styles.question}>
            <Text style={styles.prompt}>Add a contact</Text>
            <TextInput style={styles.input} value={contact.name} onChangeText={(name) => setContact({ ...contact, name })} placeholder="Name" />
            <TextInput style={[styles.input, { marginTop: 8 }]} value={contact.role} onChangeText={(role) => setContact({ ...contact, role })} placeholder="Role (owner, buyer, store keeper)" />
            <TextInput style={[styles.input, { marginTop: 8 }]} value={contact.phone} onChangeText={(phone) => setContact({ ...contact, phone })} placeholder="Phone" keyboardType="phone-pad" />
            <TextInput style={[styles.input, { marginTop: 8 }]} value={contact.email} onChangeText={(email) => setContact({ ...contact, email })} placeholder="Email" keyboardType="email-address" autoCapitalize="none" />
            <View style={[styles.rowBetween, { marginTop: 8 }]}><Text style={styles.cardCopy}>Places orders (buyer)</Text><Switch value={contact.isBuyer} onValueChange={(isBuyer) => setContact({ ...contact, isBuyer })} /></View>
            <TouchableOpacity style={styles.primary} onPress={submitContact} disabled={saving}><Text style={styles.primaryText}>Save contact</Text></TouchableOpacity>
          </View>
        </>)}

        {openSurvey && (<>
          {openSurvey.questions.map(renderQuestion)}
          <TouchableOpacity style={styles.primary} onPress={submitSurvey} disabled={saving}>{saving ? <ActivityIndicator color={tone.onAccent} /> : <Text style={styles.primaryText}>Save survey</Text>}</TouchableOpacity>
        </>)}

        {openAsset && (<>
          <View style={[styles.question, styles.rowBetween]}><Text style={styles.prompt}>Asset is at the outlet</Text><Switch value={check.present} onValueChange={(present) => setCheck({ ...check, present, condition: present ? (check.condition === 'MISSING' ? 'GOOD' : check.condition) : 'MISSING' })} /></View>
          <View style={styles.question}>
            <Text style={styles.prompt}>Condition</Text>
            <View style={styles.wrap}>{CONDITIONS.map((c) => (
              <TouchableOpacity key={c} style={[styles.chip, check.condition === c && styles.chipOn]} onPress={() => setCheck({ ...check, condition: c, present: c !== 'MISSING' })}><Text style={[styles.chipText, check.condition === c && styles.chipTextOn]}>{c.replace('_', ' ')}</Text></TouchableOpacity>
            ))}</View>
          </View>
          <View style={styles.question}><Text style={styles.prompt}>Purity: own products in the asset (%)</Text><TextInput style={styles.input} value={check.purity} onChangeText={(purity) => setCheck({ ...check, purity })} keyboardType="number-pad" placeholder="e.g. 85" /></View>
          <View style={styles.question}><Text style={styles.prompt}>Notes</Text><TextInput style={styles.input} value={check.notes} onChangeText={(notes) => setCheck({ ...check, notes })} multiline maxLength={2000} /></View>
          <TouchableOpacity style={styles.photoButton} onPress={async () => { const uri = await takePhoto(); if (uri) setCheck({ ...check, photo: uri }); }}>
            <Ionicons name={check.photo ? 'checkmark-circle' : 'camera-outline'} size={20} color={tone.accent} /><Text style={styles.photoText}>{check.photo ? 'Photo taken (tap to retake)' : 'Take photo'}</Text>
          </TouchableOpacity>
          <View style={styles.question}><Text style={styles.prompt}>Service request (optional)</Text><TextInput style={styles.input} value={issue} onChangeText={setIssue} placeholder="Describe the problem to raise a request" multiline maxLength={2000} /></View>
          <TouchableOpacity style={styles.primary} onPress={submitCheck} disabled={saving}>{saving ? <ActivityIndicator color={tone.onAccent} /> : <Text style={styles.primaryText}>Save asset check</Text>}</TouchableOpacity>
        </>)}
      </ScrollView>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12, backgroundColor: tone.header, borderBottomWidth: 1, borderBottomColor: tone.header },
  title: { fontSize: 18, fontWeight: '800', color: tone.onHeader },
  subtitle: { fontSize: 12, color: tone.headerMuted, marginTop: 2 },
  tabs: { flexDirection: 'row', padding: 12, gap: 8 },
  tab: { flex: 1, paddingVertical: 10, borderRadius: 8, borderWidth: 1, borderColor: tone.borderStrong, alignItems: 'center', backgroundColor: tone.surface },
  tabOn: { backgroundColor: tone.accent, borderColor: tone.accent },
  tabText: { fontWeight: '700', color: tone.textSoft, fontSize: 12 },
  match: { paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tone.border },
  flex: { flex: 1 },
  tabTextOn: { color: tone.onAccent },
  body: { padding: 12, paddingBottom: 48 },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: tone.surface, borderRadius: 10, borderWidth: 1, borderColor: tone.border, padding: 14, marginBottom: 10 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: tone.text },
  cardCopy: { fontSize: 12, color: tone.textMuted, marginTop: 2 },
  empty: { textAlign: 'center', color: tone.textMuted, marginTop: 24, paddingHorizontal: 12 },
  question: { backgroundColor: tone.surface, borderRadius: 10, borderWidth: 1, borderColor: tone.border, padding: 12, marginBottom: 10 },
  prompt: { fontSize: 14, fontWeight: '700', color: tone.text, marginBottom: 8 },
  input: { borderWidth: 1, borderColor: tone.borderStrong, borderRadius: 8, padding: 10, fontSize: 14, minHeight: 42, backgroundColor: tone.surface },
  row: { flexDirection: 'row', gap: 8 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, borderWidth: 1, borderColor: tone.borderStrong, backgroundColor: tone.surface },
  chipOn: { backgroundColor: tone.accent, borderColor: tone.accent },
  chipText: { color: tone.textSoft, fontWeight: '600' },
  chipTextOn: { color: tone.onAccent },
  photoButton: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: tone.accentBorder, backgroundColor: tone.accentSoft, marginBottom: 10 },
  photoText: { color: tone.accent, fontWeight: '700' },
  error: { color: tone.danger, marginTop: 6, fontSize: 12 },
  primary: { marginTop: 8, backgroundColor: tone.accent, borderRadius: 8, paddingVertical: 14, alignItems: 'center' },
  primaryText: { color: tone.onAccent, fontWeight: '800', fontSize: 15 },
}));
