import {useLocalSearchParams, usePreventRemove} from "expo-router";
import React, {useEffect, useMemo, useRef, useState} from "react";
import {ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ApiError, ManagerClient} from "../api/client";
import {useTerminal} from "../state/TerminalContext";
import {
    appendIncidentTemplate, INCIDENT_CATEGORIES, INCIDENT_DESCRIPTION_TEMPLATES, INCIDENT_ENTRY_LABELS, INCIDENT_SEVERITIES, INCIDENT_STATUSES, MAX_INCIDENT_TEXT,
    filterIncidentHistory, incidentCategoryFromParam, incidentHistoryReport, loadShipmentIncidents, submitIncidentReport,
} from "../terminal/incidents";
import type {Incident, IncidentCategory, IncidentHistoryFilter, IncidentPhoto, IncidentSeverity, IncidentShipment} from "../terminal/incidents";
import {formatDateTime, normalizeTrackingNumber} from "../terminal/shipmentLookup";
import {Banner, Button, Card, Chip, Field, Pill, SectionLabel} from "../ui/components";
import type {BannerTone} from "../ui/components";
import {IncidentPhotoField} from "../ui/IncidentPhotoField";
import {ReportButton} from "../ui/ReportButton";
import {IncidentResolutionDetails} from "../ui/IncidentResolutionDetails";
import {colors, spacing, typography} from "../ui/theme";

export default function ShipmentIncidentsScreen() {
    const {client, user, serverUrl} = useTerminal();
    const {code, category} = useLocalSearchParams<{code?: string; category?: string}>();
    const trackingNumber = normalizeTrackingNumber(code || "");
    const initialCategory = incidentCategoryFromParam(category);
    return client && user && trackingNumber
        ? <IncidentWorkspace key={JSON.stringify([serverUrl, user.userId.value, trackingNumber, initialCategory])} client={client} trackingNumber={trackingNumber} initialCategory={initialCategory}/>
        : <Banner tone="warning" title="Otwórz zgłoszenia z karty przesyłki lub dostawy"/>;
}

function IncidentWorkspace({client, trackingNumber, initialCategory}: {client: ManagerClient; trackingNumber: string; initialCategory: IncidentCategory}) {
    const insets = useSafeAreaInsets();
    const [shipment, setShipment] = useState<IncidentShipment | null>(null);
    const [incidents, setIncidents] = useState<Incident[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [revision, setRevision] = useState(0);
    const [loadedAt, setLoadedAt] = useState<string | null>(null);
    const [historyProgress, setHistoryProgress] = useState({loaded: 0, total: 0});
    const [historyFilter, setHistoryFilter] = useState<IncidentHistoryFilter>({query: "", status: "ALL", category: "ALL", criticalOnly: false});
    const [historyLimit, setHistoryLimit] = useState(10);
    const [category, setCategory] = useState<IncidentCategory>(initialCategory);
    const [severity, setSeverity] = useState<IncidentSeverity>("MEDIUM");
    const [description, setDescription] = useState("");
    const [photo, setPhoto] = useState<IncidentPhoto | null>(null);
    const [cameraOpen, setCameraOpen] = useState(false);
    const [reportedId, setReportedId] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [feedback, setFeedback] = useState<{tone: BannerTone; title: string; description?: string} | null>(null);
    const savingRef = useRef(false);
    const reportedIdRef = useRef<string | null>(null);
    const active = incidents.find((incident) => incident.status !== "RESOLVED");
    const visible = useMemo(() => filterIncidentHistory(incidents, historyFilter), [incidents, historyFilter]);
    const changeHistoryFilter = (change: Partial<IncidentHistoryFilter>) => { setHistoryFilter((current) => ({...current, ...change})); setHistoryLimit(10); };

    usePreventRemove(Boolean(description.trim() || photo || reportedId || saving || cameraOpen
        || category !== initialCategory || severity !== "MEDIUM"), ({repeat}) => {
        if (savingRef.current) {
            if (Platform.OS === "web") {
                window.alert("Trwa zapisywanie zgłoszenia. Zaczekaj na wynik wysyłki.");
            } else {
                Alert.alert("Trwa zapisywanie", "Zaczekaj na wynik wysyłki.");
            }
            return;
        }
        const discard = () => {
            reportedIdRef.current = null;
            setReportedId(null);
            setDescription("");
            setPhoto(null);
            setCameraOpen(false);
            setCategory(initialCategory);
            setSeverity("MEDIUM");
            repeat();
        };
        const message = "Niewysłane dane i zdjęcie zostaną utracone. Zapisane już zgłoszenie pozostanie w systemie.";
        if (Platform.OS === "web") {
            if (window.confirm(message)) {
                discard();
            }
        } else {
            Alert.alert("Opuścić formularz?", message, [
                {text: "Zostań", style: "cancel"}, {text: "Opuść", style: "destructive", onPress: discard},
            ]);
        }
    });

    useEffect(() => {
        let ignore = false;
        const load = async () => {
            const current = await client.incidentShipment(trackingNumber);
            if (ignore) { return; }
            const records = await loadShipmentIncidents({shipmentIncidents: async (id, page) => {
                if (ignore) { throw new Error("Odczyt przerwany"); }
                return client.shipmentIncidents(id, page);
            }}, String(current.shipmentId.value), (loaded, total) => {
                if (ignore) { throw new Error("Odczyt przerwany"); }
                setHistoryProgress({loaded, total});
            });
            if (!ignore) {
                setShipment(current);
                setIncidents(records);
                setLoadError(null);
                setLoadedAt(new Date().toISOString());
            }
        };
        load().catch((exception: Error) => {
            if (!ignore) {
                setLoadError(exception.message);
            }
        }).finally(() => {
            if (!ignore) {
                setLoading(false);
            }
        });
        return () => { ignore = true; };
    }, [client, trackingNumber, revision]);

    const refresh = () => {
        if (savingRef.current || cameraOpen) {
            return;
        }
        setLoading(true);
        setHistoryProgress({loaded: 0, total: 0});
        setLoadError(null);
        setRevision((value) => value + 1);
    };

    const save = async () => {
        if (!shipment || savingRef.current || cameraOpen) {
            return;
        }
        if (active && !reportedId && (!description.trim() && !photo)) {
            setFeedback({tone: "warning", title: "Wpisz komentarz lub dodaj zdjęcie"});
            return;
        }
        if (description.trim().length > MAX_INCIDENT_TEXT) {
            setFeedback({tone: "warning", title: "Opis może mieć maksymalnie 2000 znaków"});
            return;
        }
        savingRef.current = true;
        setSaving(true);
        setFeedback(null);
        let commentSaved = false;
        try {
            if (!active || reportedIdRef.current) {
                const id = await submitIncidentReport(client, {shipmentId: shipment.shipmentId, category, severity, description},
                    photo, reportedIdRef.current, (id) => {
                        reportedIdRef.current = id;
                        setReportedId(id);
                    });
                setFeedback({tone: "success", title: `Zgłoszenie #${id} zapisane`,
                    description: photo ? "Zdjęcie zapisano w załącznikach przesyłki." : undefined});
            } else {
                const id = String(active.incidentId.value);
                if (description.trim()) {
                    await client.commentIncident(id, description);
                    commentSaved = true;
                    setDescription("");
                }
                if (photo) {
                    await client.uploadIncidentPhoto(String(shipment.shipmentId.value), id, photo);
                }
                setFeedback({tone: "success", title: `Zgłoszenie #${id} uzupełnione`,
                    description: photo ? "Zdjęcie zapisano w załącznikach przesyłki." : undefined});
            }
            reportedIdRef.current = null;
            setReportedId(null);
            setDescription("");
            setPhoto(null);
            setCategory(initialCategory);
            setSeverity("MEDIUM");
            setLoading(true);
            setRevision((value) => value + 1);
        } catch (exception) {
            const conflict = exception instanceof ApiError && exception.status === 409;
            setFeedback({tone: "warning", title: reportedIdRef.current
                ? `Zgłoszenie #${reportedIdRef.current} zapisane, ale zdjęcie nie zostało potwierdzone`
                : commentSaved ? "Komentarz zapisany, ale zdjęcie nie zostało potwierdzone"
                : conflict ? "Przesyłka ma już otwarte zgłoszenie lub jego stan się zmienił" : "Nie udało się potwierdzić zapisu",
            description: reportedIdRef.current
                ? "Zdjęcie pozostało w formularzu. Ponów jego wysłanie; zgłoszenie nie zostanie utworzone drugi raz."
                : commentSaved ? "Zdjęcie pozostało w formularzu. Ponów wysłanie; zapisany komentarz nie zostanie dodany drugi raz."
                : conflict ? "Odświeżamy historię. Możesz uzupełnić istniejące zgłoszenie komentarzem lub zdjęciem."
                    : `${(exception as Error).message}. Formularz zachowano. Sprawdź historię przed ponowieniem wysyłki.`});
            if (conflict && !reportedIdRef.current) {
                setLoading(true);
                setRevision((value) => value + 1);
            }
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    };

    return (
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}>
            <Text selectable style={styles.code}>{trackingNumber}</Text>
            <Button label="Odśwież zgłoszenia" icon="refresh" variant="secondary" onPress={refresh} loading={loading} disabled={saving || cameraOpen}/>
            {feedback ? <Banner {...feedback}/> : null}
            {loading ? <View style={styles.loading}>
                <ActivityIndicator color={colors.primary}/>
                <Text style={styles.hint}>Odczyt historii: {historyProgress.loaded}/{historyProgress.total}</Text>
            </View> : loadError ? (
                <Banner tone="danger" title="Nie udało się pobrać zgłoszeń" description={loadError}/>
            ) : shipment ? (
                <>
                    <Card>
                        <SectionLabel>{reportedId ? `Dokończ zgłoszenie #${reportedId}` : active ? `Uzupełnij zgłoszenie #${active.incidentId.value}` : "Zgłoś problem"}</SectionLabel>
                        {reportedId ? <Banner tone="info" title="Zgłoszenie jest już w systemie" description="Możesz ponowić wysyłanie zdjęcia lub usunąć je i zakończyć."/>
                            : active ? <Banner tone="info" title="Ta przesyłka ma otwarte zgłoszenie" description="Dodaj komentarz lub zdjęcie do istniejącej sprawy."/>
                            : (
                                <>
                                    <Text style={styles.hint}>Rodzaj problemu</Text>
                                    <View style={styles.chips}>
                                        {(Object.entries(INCIDENT_CATEGORIES) as [IncidentCategory, string][]).map(([value, label]) => (
                                            <Chip key={value} label={label} selected={category === value}
                                                  onPress={saving ? undefined : () => setCategory(value)}/>
                                        ))}
                                    </View>
                                    <Text style={styles.hint}>Priorytet</Text>
                                    <View style={styles.chips}>
                                        {(Object.entries(INCIDENT_SEVERITIES) as [IncidentSeverity, string][]).map(([value, label]) => (
                                            <Chip key={value} label={label} selected={severity === value}
                                                  onPress={saving ? undefined : () => setSeverity(value)}/>
                                        ))}
                                    </View>
                                </>
                            )}
                        <Field label={active && !reportedId ? "Komentarz" : "Opis problemu"} value={description} onChangeText={setDescription}
                               multiline maxLength={MAX_INCIDENT_TEXT} editable={!saving && !reportedId} placeholder="Co się stało?" style={styles.textArea}/>
                        {!reportedId ? <>
                            <Text style={styles.hint}>Dodaj wybrany opis i sprawdź treść przed wysłaniem:</Text>
                            <View style={styles.chips}>
                                {(INCIDENT_DESCRIPTION_TEMPLATES[active?.category || category] || []).map((template) => <Chip key={template} label={template}
                                    onPress={saving || cameraOpen ? undefined : () => {
                                        try { setDescription(appendIncidentTemplate(description, template)); }
                                        catch (exception) { setFeedback({tone: "warning", title: "Nie dodano opisu", description: (exception as Error).message}); }
                                    }}/>) }
                            </View>
                        </> : null}
                        <Text style={styles.hint}>{description.length}/{MAX_INCIDENT_TEXT}</Text>
                        <IncidentPhotoField photo={photo} onChange={setPhoto} onCameraChange={setCameraOpen} disabled={saving}/>
                        <Button label={reportedId ? photo ? "Ponów wysłanie zdjęcia" : "Zakończ zgłoszenie" : active ? "Uzupełnij zgłoszenie" : "Wyślij zgłoszenie"}
                                icon="upload" loading={saving} disabled={cameraOpen} onPress={() => { void save(); }}/>
                    </Card>
                    <SectionLabel>{`Historia zgłoszeń (${visible.length}/${incidents.length})`}</SectionLabel>
                    <Field label="Szukaj w historii zgłoszeń" icon="search" placeholder="Numer zgłoszenia, opis lub komentarz" value={historyFilter.query}
                        onChangeText={(query) => changeHistoryFilter({query})}/>
                    <View style={styles.chips}>
                        <Chip label="Wszystkie stany" selected={historyFilter.status === "ALL"} onPress={() => changeHistoryFilter({status: "ALL"})}/>
                        <Chip label="Aktywne" selected={historyFilter.status === "ACTIVE"} onPress={() => changeHistoryFilter({status: "ACTIVE"})}/>
                        {(Object.entries(INCIDENT_STATUSES) as [Incident["status"], string][]).map(([status, label]) => <Chip key={status} label={label}
                            selected={historyFilter.status === status} onPress={() => changeHistoryFilter({status})}/>)}
                        <Chip label="Tylko krytyczne" selected={historyFilter.criticalOnly} onPress={() => changeHistoryFilter({criticalOnly: !historyFilter.criticalOnly})}/>
                    </View>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                        <Chip label="Wszystkie rodzaje" selected={historyFilter.category === "ALL"} onPress={() => changeHistoryFilter({category: "ALL"})}/>
                        {(Object.entries(INCIDENT_CATEGORIES) as [IncidentCategory, string][]).map(([category, label]) => <Chip key={category} label={label}
                            selected={historyFilter.category === category} onPress={() => changeHistoryFilter({category})}/>)}
                    </ScrollView>
                    {historyFilter.query || historyFilter.status !== "ALL" || historyFilter.category !== "ALL" || historyFilter.criticalOnly ? <Button label="Wyczyść filtry historii" variant="ghost"
                        onPress={() => changeHistoryFilter({query: "", status: "ALL", category: "ALL", criticalOnly: false})}/> : null}
                    {loadedAt ? <Text style={styles.hint}>Odczyt: {formatDateTime(loadedAt)}. Filtry historii nie zmieniają zgłoszenia uzupełnianego w formularzu.</Text> : null}
                    <ReportButton title="Historia zgłoszeń przesyłki" filename="manager-zgloszenia.txt" disabled={saving || cameraOpen || !loadedAt}
                        message={incidentHistoryReport(visible, {trackingNumber, totalIncidents: incidents.length, loadedAt})}/>
                    <Text style={styles.hint}>Raport zawiera zapisane opisy i komentarze wszystkich wyników filtrów, również pozycji jeszcze nierozwiniętych.</Text>
                    {!visible.length ? <Text style={styles.hint}>{incidents.length ? "Brak zgłoszeń pasujących do filtrów." : "Brak wcześniejszych zgłoszeń dla tej przesyłki."}</Text> : visible.slice(0, historyLimit).map((incident) => (
                        <Card key={String(incident.incidentId.value)}>
                            <SectionLabel>{`Zgłoszenie #${incident.incidentId.value}`}</SectionLabel>
                            <View style={styles.chips}>
                                <Pill tone={incident.status === "RESOLVED" ? "success" : "warning"} label={INCIDENT_STATUSES[incident.status]}/>
                                <Pill tone={incident.severity === "CRITICAL" ? "danger" : "neutral"} label={INCIDENT_SEVERITIES[incident.severity]}/>
                            </View>
                            <Text style={styles.title}>{INCIDENT_CATEGORIES[incident.category]}</Text>
                            <IncidentResolutionDetails incident={incident}/>
                            {incident.description ? <Text style={styles.text}>{incident.description}</Text> : null}
                            <Text style={styles.hint}>Zgłosił: {incident.reporter.username || "—"} · {formatDateTime(incident.reportedAt)}</Text>
                            {incident.assignee ? <Text style={styles.hint}>Obsługuje: {incident.assignee.username || "—"}</Text> : null}
                            {incident.entries.map((entry, index) => (
                                <View key={`${entry.occurredAt}-${index}`} style={styles.entry}>
                                    <Text style={styles.text}>{INCIDENT_ENTRY_LABELS[entry.type] || entry.type} · {entry.actor.username || "—"}</Text>
                                    <Text style={styles.hint}>{formatDateTime(entry.occurredAt)}</Text>
                                    {entry.text ? <Text style={styles.text}>{entry.text}</Text> : null}
                                </View>
                            ))}
                        </Card>
                    ))}
                    {visible.length > historyLimit ? <Button label={`Pokaż kolejne zgłoszenia (pozostało ${visible.length - historyLimit})`} variant="secondary"
                        onPress={() => setHistoryLimit((value) => value + 10)}/> : null}
                </>
            ) : null}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    content: {padding: spacing.lg, gap: spacing.lg},
    loading: {gap: spacing.sm, alignItems: "center"},
    code: {...typography.code, color: colors.text, fontSize: 18, fontWeight: "700"},
    title: {color: colors.text, fontSize: 16, fontWeight: "700"},
    text: {color: colors.text, fontSize: 14},
    hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19},
    chips: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    textArea: {minHeight: 88, textAlignVertical: "top"},
    entry: {borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.md, gap: spacing.xs},
});
