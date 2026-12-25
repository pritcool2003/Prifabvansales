import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import { printAPI } from '../../services/api';
import { InvoiceDocumentDTO } from '../../services/document/types';
import { renderDocumentHtml } from '../../services/document/documentRenderer';
import {
  createPdfFromHtml,
  loadDocumentSnapshot,
  saveDocumentSnapshot,
  shareDocumentHtmlAsPdf,
  sharePdfFile,
} from '../../services/document/documentOutputService';
import {
  DiscoveredPrinter,
  PaperWidthMm,
  PrintError,
  printerService,
} from '../../services/printing';
import { themed, tone } from '../../theme';

const stripHtml = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|table|h1|h2)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();

type RouteParams = {
  kind?: 'invoices' | 'collections' | 'returns' | 'orders';
  id?: string;
  format?: 'a4' | 'thermal';
  /** Pre-built financial snapshot — used for offline PDF/preview. */
  documentSnapshot?: InvoiceDocumentDTO;
};

export default function PrintPreviewScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const params = (route.params || {}) as RouteParams;
  const kind = params.kind;
  const id = params.id;
  const initialFormat = params.format === 'thermal' ? 'thermal' : 'a4';

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [format, setFormat] = useState<'a4' | 'thermal'>(initialFormat);
  const [html, setHtml] = useState('');
  const [documentNo, setDocumentNo] = useState('Document');
  const [sourceLabel, setSourceLabel] = useState('');
  const [snapshot, setSnapshot] = useState<InvoiceDocumentDTO | null>(params.documentSnapshot || null);
  const [pdfUri, setPdfUri] = useState<string | null>(null);
  const [paperWidthMm, setPaperWidthMm] = useState<PaperWidthMm>(80);
  const [printers, setPrinters] = useState<DiscoveredPrinter[]>([]);
  const [printerStatus, setPrinterStatus] = useState('Printer not connected');

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setPdfUri(null);
    try {
      await printerService.initialize().catch(() => undefined);
      const config = await printerService.getConfiguration().catch(() => null);
      if (config?.paperWidthMm) setPaperWidthMm(config.paperWidthMm);
      const status = await printerService.getStatus().catch(() => null);
      if (status) {
        setPrinterStatus(status.connected ? `Connected: ${status.detail || 'printer'}` : status.detail || 'Not connected');
      }

      let activeSnapshot = params.documentSnapshot || null;
      if (!activeSnapshot && id) {
        activeSnapshot = await loadDocumentSnapshot(id);
      }

      if (activeSnapshot) {
        setSnapshot(activeSnapshot);
        const rendered = renderDocumentHtml(activeSnapshot, format, paperWidthMm);
        setHtml(rendered);
        setDocumentNo(activeSnapshot.documentNo || 'Document');
        setSourceLabel('Offline financial snapshot');
        await saveDocumentSnapshot(activeSnapshot.sourceId || id || activeSnapshot.documentNo, activeSnapshot);
        return;
      }

      if (!kind || !id || kind === 'orders') {
        throw new Error('No offline snapshot and no server document reference available.');
      }

      const preview = await printAPI.preview(kind as 'invoices' | 'collections' | 'returns', id, format);
      setHtml(preview?.html || '');
      setDocumentNo(preview?.documentNo || 'Document');
      setSourceLabel(`Server print template (${preview?.format || format})`);
      setSnapshot(null);
    } catch (error: any) {
      Alert.alert('Preview failed', error?.message || 'Unable to render this document.', [
        { text: 'OK', onPress: () => navigation.goBack() },
      ]);
    } finally {
      setLoading(false);
    }
  }, [format, id, kind, navigation, paperWidthMm, params.documentSnapshot]);

  useEffect(() => {
    loadPreview();
  }, [loadPreview]);

  const textPreview = useMemo(() => stripHtml(html || ''), [html]);

  const ensurePdf = async () => {
    if (!html) throw new Error('Nothing to export.');
    if (pdfUri) return pdfUri;
    const uri = await createPdfFromHtml(html);
    setPdfUri(uri);
    return uri;
  };

  const handleShare = async () => {
    try {
      setBusy(true);
      await shareDocumentHtmlAsPdf(html, {
        documentNo,
        message: `${documentNo} — values from recorded invoice/order (no recalculation).`,
      });
    } catch (error: any) {
      Alert.alert('Share failed', error?.message || 'Unable to open the share sheet.');
    } finally {
      setBusy(false);
    }
  };

  const handlePdf = async () => {
    try {
      setBusy(true);
      const uri = await ensurePdf();
      Alert.alert('PDF ready', 'PDF generated from the preview HTML.', [
        { text: 'Share PDF', onPress: () => sharePdfFile(uri).catch(() => undefined) },
        { text: 'OK' },
      ]);
    } catch (error: any) {
      Alert.alert('PDF failed', error?.message || 'Unable to generate PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleDiscover = async () => {
    try {
      setBusy(true);
      const found = await printerService.discoverPrinters();
      setPrinters(found);
      if (found.length === 0) {
        Alert.alert('No printers found', 'Pair a Bluetooth ESC/POS printer, or install the native Bluetooth module in a custom build.');
      }
    } catch (error: any) {
      const message = error instanceof PrintError ? `[${error.code}] ${error.message}` : error?.message;
      Alert.alert('Discover failed', message || 'Unable to discover printers.');
    } finally {
      setBusy(false);
    }
  };

  const handleConnect = async (printer: DiscoveredPrinter) => {
    try {
      setBusy(true);
      await printerService.connect(printer);
      setPrinterStatus(`Connected: ${printer.name}`);
      Alert.alert('Connected', printer.name);
    } catch (error: any) {
      const message = error instanceof PrintError ? `[${error.code}] ${error.message}` : error?.message;
      Alert.alert('Connect failed', message || 'Unable to connect.');
    } finally {
      setBusy(false);
    }
  };

  const handleThermalPrint = async () => {
    try {
      setBusy(true);
      await printerService.updateConfiguration({ paperWidthMm });
      if (snapshot) {
        const result = await printerService.printDocument(snapshot, {
          paperWidthMm,
          enqueueIfOffline: true,
        });
        Alert.alert(
          result.ok ? 'Printed' : 'Queued',
          result.message || (result.ok ? 'Sent to printer.' : 'Job queued for retry when printer is available.')
        );
        return;
      }
      const result = await printerService.printHtml(html, {
        documentNo,
        paperWidthMm,
        plainText: textPreview,
      });
      Alert.alert(result.ok ? 'Printed' : 'Print status', result.message || 'Done');
    } catch (error: any) {
      const message = error instanceof PrintError ? `[${error.code}] ${error.message}` : error?.message;
      Alert.alert('Print failed', message || 'Unable to print.');
    } finally {
      setBusy(false);
    }
  };

  const handleTestPrint = async () => {
    try {
      setBusy(true);
      await printerService.printTest(paperWidthMm);
      Alert.alert('Test sent', 'ESC/POS test page submitted.');
    } catch (error: any) {
      const message = error instanceof PrintError ? `[${error.code}] ${error.message}` : error?.message;
      Alert.alert('Test failed', message || 'Unable to print test page.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={28} color={tone.onHeader} />
        </TouchableOpacity>
        <Text style={styles.title}>Invoice Output</Text>
        <View style={{ width: 28 }} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={tone.accent} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.meta}>
            <Text style={styles.metaTitle}>{documentNo}</Text>
            <Text style={styles.metaText}>
              {kind || snapshot?.documentType || 'document'} | {format} | {sourceLabel}
            </Text>
          </View>

          <View style={styles.formatRow}>
            <TouchableOpacity
              style={[styles.formatBtn, format === 'a4' && styles.formatBtnActive]}
              onPress={() => setFormat('a4')}
            >
              <Text style={[styles.formatText, format === 'a4' && styles.formatTextActive]}>A4 PDF</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.formatBtn, format === 'thermal' && styles.formatBtnActive]}
              onPress={() => setFormat('thermal')}
            >
              <Text style={[styles.formatText, format === 'thermal' && styles.formatTextActive]}>Thermal</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.actions}>
            <TouchableOpacity style={styles.actionBtn} onPress={handlePdf} disabled={busy || !html}>
              <Ionicons name="document-outline" size={18} color={tone.onAccent} />
              <Text style={styles.actionText}>PDF</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.actionBtn, styles.shareBtn]} onPress={handleShare} disabled={busy || !html}>
              <Ionicons name="share-outline" size={18} color={tone.onAccent} />
              <Text style={styles.actionText}>Share</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.actionBtn, styles.printBtn]} onPress={handleThermalPrint} disabled={busy || !html}>
              <Ionicons name="print-outline" size={18} color={tone.onAccent} />
              <Text style={styles.actionText}>Print</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.printerCard}>
            <Text style={styles.printerTitle}>Thermal Printer</Text>
            <Text style={styles.metaText}>{printerStatus}</Text>
            <View style={styles.formatRow}>
              <TouchableOpacity
                style={[styles.formatBtn, paperWidthMm === 58 && styles.formatBtnActive]}
                onPress={() => setPaperWidthMm(58)}
              >
                <Text style={[styles.formatText, paperWidthMm === 58 && styles.formatTextActive]}>58mm</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.formatBtn, paperWidthMm === 80 && styles.formatBtnActive]}
                onPress={() => setPaperWidthMm(80)}
              >
                <Text style={[styles.formatText, paperWidthMm === 80 && styles.formatTextActive]}>80mm</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.actions}>
              <TouchableOpacity style={[styles.actionBtn, styles.secondaryBtn]} onPress={handleDiscover} disabled={busy}>
                <Text style={styles.actionText}>Discover</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.actionBtn, styles.secondaryBtn]} onPress={handleTestPrint} disabled={busy}>
                <Text style={styles.actionText}>Test</Text>
              </TouchableOpacity>
            </View>
            {printers.map((printer) => (
              <TouchableOpacity key={printer.id} style={styles.printerRow} onPress={() => handleConnect(printer)} disabled={busy}>
                <Text style={styles.printerName}>{printer.name}</Text>
                <Text style={styles.metaText}>{printer.address}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.hint}>
            Print uses the vendor-independent PrinterService (ESC/POS Bluetooth by default). WhatsApp/Email stay on Share.
          </Text>

          {snapshot ? (
            <View style={styles.totalsBox}>
              <Text style={styles.totalsTitle}>Recorded totals (DTO — not recalculated)</Text>
              <Text style={styles.totalsLine}>Subtotal: AED {Number(snapshot.subtotal || 0).toFixed(2)}</Text>
              <Text style={styles.totalsLine}>VAT: AED {Number(snapshot.vatTotal || 0).toFixed(2)}</Text>
              <Text style={styles.totalsLine}>Grand Total: AED {Number(snapshot.grandTotal || 0).toFixed(2)}</Text>
            </View>
          ) : null}

          <View style={styles.paper}>
            <Text style={styles.printText}>{textPreview || 'No preview content'}</Text>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: tone.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    backgroundColor: tone.header,
    borderBottomWidth: 1,
    borderBottomColor: tone.header,
  },
  title: { fontSize: 18, fontWeight: '800', color: tone.onHeader },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, paddingBottom: 40 },
  meta: { marginBottom: 12 },
  metaTitle: { fontSize: 18, fontWeight: '800', color: tone.text },
  metaText: { marginTop: 3, color: tone.textMuted, fontWeight: '700' },
  formatRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  formatBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: tone.borderStrong,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: tone.surface,
  },
  formatBtnActive: { backgroundColor: tone.accentSoft, borderColor: tone.accent },
  formatText: { fontWeight: '700', color: tone.textMuted },
  formatTextActive: { color: tone.accent },
  actions: { flexDirection: 'row', gap: 10, marginBottom: 8 },
  actionBtn: {
    flex: 1,
    backgroundColor: tone.accent,
    borderRadius: 8,
    paddingVertical: 12,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  shareBtn: { backgroundColor: tone.success },
  printBtn: { backgroundColor: tone.accent },
  secondaryBtn: { backgroundColor: tone.neutral },
  actionText: { color: tone.onAccent, fontWeight: '800' },
  hint: { color: tone.textMuted, fontSize: 12, marginBottom: 12, lineHeight: 17 },
  printerCard: {
    borderWidth: 1,
    borderColor: tone.border,
    borderRadius: 8,
    backgroundColor: tone.surface,
    padding: 12,
    marginBottom: 12,
  },
  printerTitle: { fontWeight: '800', color: tone.text, marginBottom: 4 },
  printerRow: {
    borderTopWidth: 1,
    borderTopColor: tone.border,
    paddingVertical: 10,
  },
  printerName: { fontWeight: '700', color: tone.text },
  totalsBox: {
    backgroundColor: tone.successSoft,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: tone.successBorder,
    padding: 12,
    marginBottom: 12,
  },
  totalsTitle: { fontWeight: '800', color: tone.success, marginBottom: 6 },
  totalsLine: { color: tone.success, fontWeight: '600', marginTop: 2 },
  paper: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: tone.borderStrong,
    backgroundColor: tone.surface,
    padding: 14,
  },
  printText: { fontFamily: 'monospace', color: tone.text, fontSize: 12, lineHeight: 18 },
}));
