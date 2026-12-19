import {router, useFocusEffect} from "expo-router";
import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {ActivityIndicator, AppState, FlatList, Keyboard, RefreshControl, ScrollView, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ManagerClient} from "../../api/client";
import {useTerminal} from "../../state/TerminalContext";
import {filterIncidentHistory, INCIDENT_CATEGORIES, INCIDENT_SEVERITIES, INCIDENT_STATUSES, incidentLastActivity, incidentTrackingNumber, loadMyIncidents, myIncidentsReport, summarizeMyIncidents} from "../../terminal/incidents";
import type {Incident, IncidentCategory, IncidentHistoryFilter} from "../../terminal/incidents";
import {formatDateTime, normalizeTrackingNumber} from "../../terminal/shipmentLookup";
import {BarcodeCamera} from "../../ui/BarcodeCamera";
import {ReportButton} from "../../ui/ReportButton";
import {IncidentResolutionDetails} from "../../ui/IncidentResolutionDetails";
import {Banner, Button, Card, Chip, Field, Pill, IconButton, Disclosure, ScreenHeading, SegmentedControl, SectionLabel} from "../../ui/components";
import {colors, spacing, typography} from "../../ui/theme";

export default function MyIncidentsScreen() {
    const {client, user, serverUrl} = useTerminal();
    return client && user ? <MyIncidentsWorkspace key={JSON.stringify([serverUrl, user.userId.value])} client={client} userId={String(user.userId.value)}/>
        : <Banner tone="warning" title="Zaloguj się, aby wyświetlić przypisane zgłoszenia"/>;
}

function MyIncidentsWorkspace({client, userId}: {client: ManagerClient; userId: string}) {
    const insets = useSafeAreaInsets();
    const [incidents, setIncidents] = useState<Incident[]>([]);
    const [filter, setFilter] = useState<IncidentHistoryFilter>({query: "", status: "ACTIVE", category: "ALL", criticalOnly: false, order: "PRIORITY"});
    const [loading, setLoading] = useState(true);
    const [progress, setProgress] = useState({loaded: 0, total: 0});
    const [error, setError] = useState<string | null>(null);
    const [loadedAt, setLoadedAt] = useState<string | null>(null);
    const [camera, setCamera] = useState(false);
    const [opening, setOpening] = useState<string | null>(null);
    const [actionError, setActionError] = useState<{id: string; message: string} | null>(null);
    const focused = useRef(false);
    const generation = useRef(0);
    const openingRef = useRef(false);
    const openingVersion = useRef(0);
    const visible = useMemo(() => filterIncidentHistory(incidents, filter), [incidents, filter]);
    const summary = summarizeMyIncidents(incidents);

    const load = useCallback(async () => {
        const current = ++generation.current;
        const requireCurrent = () => { if (!focused.current || generation.current !== current) { throw new Error("Odczyt przerwany"); } };
        setLoading(true); setError(null); setActionError(null); setProgress({loaded: 0, total: 0});
        try {
            const records = await loadMyIncidents({myIncidents: async (page) => { requireCurrent(); return client.myIncidents(page); }}, userId,
                (loaded, total) => { requireCurrent(); setProgress({loaded, total}); });
            requireCurrent();
            setIncidents(records); setLoadedAt(new Date().toISOString());
        } catch (exception) {
            if (focused.current && generation.current === current) {
                setIncidents([]); setLoadedAt(null); setError((exception as Error).message);
            }
        } finally { if (focused.current && generation.current === current) { setLoading(false); } }
    }, [client, userId]);

    useFocusEffect(useCallback(() => {
        focused.current = true; void load();
        return () => { focused.current = false; generation.current++; setCamera(false); openingVersion.current++; openingRef.current = false; setOpening(null); };
    }, [load]));

    useEffect(() => {
        const subscription = AppState.addEventListener("change", (state) => {
            if (state === "active" && focused.current) { void load(); }
            else if (state !== "active") { generation.current++; setCamera(false); openingVersion.current++; openingRef.current = false; setOpening(null); }
        });
        return () => subscription.remove();
    }, [load]);

    const openShipment = async (incident: Incident) => {
        if (openingRef.current || loading) { return; }
        const id = String(incident.incidentId.value);
        const current = generation.current;
        const currentOpening = ++openingVersion.current;
        openingRef.current = true; setOpening(id); setActionError(null);
        try {
            const code = await incidentTrackingNumber(client, incident);
            if (focused.current && current === generation.current) { router.push({pathname: "/shipment-incidents", params: {code}}); }
        } catch (exception) {
            if (focused.current && current === generation.current) { setActionError({id, message: (exception as Error).message}); }
        } finally {
            if (currentOpening === openingVersion.current) {
                openingRef.current = false;
                if (focused.current) { setOpening(null); }
            }
        }
    };

    return <FlatList data={visible} keyExtractor={(incident) => String(incident.incidentId.value)} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
        contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { void load(); }} tintColor={colors.primary}/>}
        ListHeaderComponent={<View style={styles.header}>
            <ScreenHeading eyebrow="Zgłoszenia i kontakt" title="Twoje sprawy" subtitle="Problemy przypisane do Ciebie" action={<IconButton icon="refresh" label="Odśwież moje zgłoszenia" disabled={loading} onPress={() => { void load(); }}/>}/>
            {loading ? <View style={styles.pills}><ActivityIndicator color={colors.primary}/><Text style={styles.hint}>Odczyt: {progress.loaded}/{progress.total}</Text></View> : null}
            {error ? <Banner tone="warning" title="Nie odczytano przypisanych zgłoszeń" description={error}/> : null}
            {loadedAt && !error && summary.critical > 0 ? <Banner tone="danger" title={`Krytyczne sprawy: ${summary.critical}`} description="Zacznij od zgłoszeń o najwyższej pilności."/> : null}
            <View style={styles.searchRow}><View style={styles.searchInput}><Field label="Szukaj w moich zgłoszeniach" hideLabel icon="search" placeholder="Paczka lub opis problemu" value={filter.query}
                onChangeText={(query) => setFilter((current) => ({...current, query}))}/></View>
            <IconButton icon={camera ? "close" : "camera"} label={camera ? "Zamknij aparat" : "Skanuj paczkę do wyszukania"} onPress={() => setCamera((value) => !value)} size={50}/></View>
            {camera ? <BarcodeCamera height={160} onScan={(code) => { setFilter((current) => ({...current, query: normalizeTrackingNumber(code), status: "ALL", category: "ALL", criticalOnly: false})); setCamera(false); Keyboard.dismiss(); }}/> : null}
            <SegmentedControl<IncidentHistoryFilter["status"]> value={filter.status} options={[
                {value: "ACTIVE", label: loadedAt ? `Aktywne (${summary.active})` : "Aktywne"}, {value: "ALL", label: "Wszystkie"}, {value: "RESOLVED", label: "Rozwiązane"},
            ]} onChange={(status) => setFilter((current) => ({...current, status}))}/>
            <Disclosure title="Filtry i raport" hint={`${filter.category === "ALL" ? "Wszystkie rodzaje" : INCIDENT_CATEGORIES[filter.category]}${filter.criticalOnly ? " · Tylko krytyczne" : ""} · ${filter.order === "PRIORITY" ? "Najpilniejsze" : filter.order === "NEWEST" ? "Najnowsze" : "Ostatnia aktywność"}`}>
            <View style={styles.pills}>
                <Chip label="Wszystkie stany" selected={filter.status === "ALL"} onPress={() => setFilter((current) => ({...current, status: "ALL"}))}/>
                <Chip label="Aktywne" selected={filter.status === "ACTIVE"} onPress={() => setFilter((current) => ({...current, status: "ACTIVE"}))}/>
                {(Object.entries(INCIDENT_STATUSES) as [Incident["status"], string][]).map(([status, label]) => <Chip key={status} label={label} selected={filter.status === status}
                    onPress={() => setFilter((current) => ({...current, status}))}/>)}
                <Chip label="Tylko krytyczne" selected={filter.criticalOnly} onPress={() => setFilter((current) => ({...current, criticalOnly: !current.criticalOnly}))}/>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pills}>
                <Chip label="Wszystkie rodzaje" selected={filter.category === "ALL"} onPress={() => setFilter((current) => ({...current, category: "ALL"}))}/>
                {(Object.entries(INCIDENT_CATEGORIES) as [IncidentCategory, string][]).map(([category, label]) => <Chip key={category} label={label} selected={filter.category === category}
                    onPress={() => setFilter((current) => ({...current, category}))}/>)}
            </ScrollView>
            <View style={styles.pills}>
                <Chip label="Najpilniejsze" selected={filter.order === "PRIORITY"} onPress={() => setFilter((current) => ({...current, order: "PRIORITY"}))}/>
                <Chip label="Najnowsze" selected={filter.order === "NEWEST"} onPress={() => setFilter((current) => ({...current, order: "NEWEST"}))}/>
                <Chip label="Ostatnia aktywność" selected={filter.order === "RECENT_ACTIVITY"} onPress={() => setFilter((current) => ({...current, order: "RECENT_ACTIVITY"}))}/>
            </View>
            {filter.query || filter.status !== "ALL" || filter.category !== "ALL" || filter.criticalOnly ? <Button label="Wyczyść filtry" variant="ghost"
                onPress={() => setFilter((current) => ({...current, query: "", status: "ALL", category: "ALL", criticalOnly: false}))}/> : null}
            
            <ReportButton title="Moje przypisane zgłoszenia" filename="manager-moje-zgloszenia.txt" disabled={loading || Boolean(error) || !loadedAt}
                message={myIncidentsReport(visible, {totalIncidents: incidents.length, loadedAt})}/>
                <Button label="Robocze komentarze zgłoszeń" icon="message" variant="secondary" onPress={() => router.push({pathname: "/delivery-drafts", params: {kind: "INCIDENT"}})}/>
            </Disclosure>
            <Text style={styles.hint}>{visible.length} z {incidents.length} zgłoszeń{loadedAt ? ` · Dane z ${formatDateTime(loadedAt)}` : ""}</Text>
        </View>}
        renderItem={({item}) => <Card>
            <SectionLabel>{`Zgłoszenie #${item.incidentId.value}`}</SectionLabel>
            <Text selectable style={styles.code}>{item.trackingNumber || "Numer paczki nieustalony"}</Text>
            <View style={styles.pills}><Pill label={INCIDENT_STATUSES[item.status]} tone={item.status === "RESOLVED" ? "success" : "warning"}/>
                <Pill label={INCIDENT_SEVERITIES[item.severity]} tone={item.severity === "CRITICAL" ? "danger" : "neutral"}/></View>
            <Text style={styles.title}>{INCIDENT_CATEGORIES[item.category]}</Text>
            {item.description ? <Text style={styles.text} numberOfLines={2}>{item.description}</Text> : null}
            <Disclosure title="Daty i sposób rozwiązania">
            <Text style={styles.hint}>Zgłoszono: {formatDateTime(item.reportedAt)}</Text>
            <Text style={styles.hint}>Ostatnia aktywność: {formatDateTime(incidentLastActivity(item))}</Text>
            <IncidentResolutionDetails incident={item}/>
            </Disclosure>
            <Button label="Otwórz sprawę" icon="message" disabled={loading} onPress={() => router.push({pathname: "/incident", params: {incidentId: String(item.incidentId.value)}})}/>
            {actionError?.id === String(item.incidentId.value) ? <Banner tone="warning" title="Nie otwarto historii paczki" description={actionError.message}/> : null}
            <Button label="Historia paczki" icon="history" variant="secondary" loading={opening === String(item.incidentId.value)} disabled={loading || opening !== null}
                onPress={() => { void openShipment(item); }}/>
        </Card>}
        ListEmptyComponent={!loading && !error ? <Text style={styles.hint}>{incidents.length ? "Brak przypisanych spraw pasujących do filtrów." : "Nie masz zgłoszeń przypisanych do swojego konta."}</Text> : undefined}/>;
}

const styles = StyleSheet.create({
    content: {padding: spacing.lg, gap: spacing.md, width: "100%", maxWidth: 760, alignSelf: "center"}, header: {gap: spacing.md},
    searchRow: {flexDirection: "row", alignItems: "center", gap: spacing.sm}, searchInput: {flex: 1},
    pills: {flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm},
    hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19}, code: {...typography.code, color: colors.text, fontSize: 16, fontWeight: "700"},
    title: {color: colors.text, fontSize: 16, fontWeight: "700"}, text: {color: colors.text, fontSize: 14},
});
