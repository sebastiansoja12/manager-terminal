import {router, useFocusEffect, useLocalSearchParams} from "expo-router";
import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {ActivityIndicator, AppState, FlatList, Keyboard, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {useTerminal} from "../state/TerminalContext";
import {ApiError, ManagerClient} from "../api/client";
import {filterProcesses, hasNextPage, mergeProcessPages, OUTCOME_LABELS, outcomeTone, pageItems, parcelCount, processListReport, summarizeProcess} from "../terminal/processes";
import type {ProcessOutcome, ProcessSummary} from "../terminal/processes";
import type {ScanMode} from "../terminal/types";
import {formatDateTime, normalizeTrackingNumber} from "../terminal/shipmentLookup";
import {Banner, Button, Chip, Field, Pill} from "../ui/components";
import {BarcodeCamera} from "../ui/BarcodeCamera";
import {ReportButton} from "../ui/ReportButton";
import {Icon} from "../ui/Icon";
import {colors, MODES, modeMeta, radius, spacing} from "../ui/theme";

const PAGE_SIZE = 20;

function ProcessRow({process}: {process: ProcessSummary}) {
    const meta = process.mode ? modeMeta(process.mode) : null;
    const newNumbers = process.parcels.filter((parcel) => parcel.newTrackingNumber).length;
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${process.title}, ${process.outcomeLabel}`}
            onPress={() => router.push({pathname: "/process", params: {processId: process.id}})}
            style={({pressed}) => [styles.row, pressed && styles.pressed]}
        >
            <View style={styles.rowIcon}>
                <Icon name={meta?.icon || "list"} size={22} color={meta?.color || colors.textMuted}/>
            </View>
            <View style={styles.rowText}>
                <Text style={styles.title} numberOfLines={1}>{process.title}</Text>
                {process.subtitle ? <Text style={styles.subtitle} numberOfLines={1}>{process.subtitle}</Text> : null}
                <View style={styles.pills}>
                    <Pill tone={outcomeTone(process.outcome)} dot label={process.outcomeLabel}/>
                    {process.parcels.length ? <Pill label={parcelCount(process.parcels.length)}/> : null}
                    {newNumbers ? <Pill tone="info" label={newNumbers === 1 ? "Nowy numer" : `Nowe numery: ${newNumbers}`}/> : null}
                </View>
                {process.createdAt ? <Text style={styles.time}>{formatDateTime(process.createdAt)}</Text> : null}
            </View>
            <Icon name="chevronRight" size={20} color={colors.textMuted}/>
        </Pressable>
    );
}

export default function ProcessesScreen() {
    const {client, user, serverUrl} = useTerminal();
    const {code} = useLocalSearchParams<{code?: string}>();
    const initialCode = normalizeTrackingNumber(code);
    return client && user ? <ProcessesWorkspace key={JSON.stringify([serverUrl, user.userId.value, initialCode])} client={client} initialCode={initialCode}/>
        : <Banner tone="warning" title="Zaloguj się, aby wyświetlić procesy"/>;
}

function ProcessesWorkspace({client, initialCode}: {client: ManagerClient; initialCode: string}) {
    const insets = useSafeAreaInsets();
    const [processes, setProcesses] = useState<ProcessSummary[]>([]);
    const [more, setMore] = useState(false);
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [loadedAt, setLoadedAt] = useState<string | null>(null);
    const [query, setQuery] = useState(initialCode);
    const [mode, setMode] = useState<ScanMode | "ALL">("ALL");
    const [outcome, setOutcome] = useState<ProcessOutcome | "ALL">("ALL");
    const [camera, setCamera] = useState(false);
    const processesRef = useRef<ProcessSummary[]>([]);
    const pageRef = useRef(0);
    const moreRef = useRef(false);
    const busy = useRef(false);
    const focused = useRef(false);
    const generation = useRef(0);
    const initialized = useRef(false);
    const visible = useMemo(() => filterProcesses(processes, query, mode, outcome), [processes, query, mode, outcome]);
    const filtered = Boolean(query.trim()) || mode !== "ALL" || outcome !== "ALL";

    const loadPage = useCallback(async (first: boolean) => {
        if (!focused.current || !first && (busy.current || !moreRef.current)) { return; }
        if (first) { generation.current++; }
        const current = generation.current;
        const active = () => focused.current && generation.current === current;
        const page = first ? 0 : pageRef.current + 1;
        busy.current = true;
        setRefreshing(first); setLoadingMore(!first); setError(null);
        try {
            const loaded = await client.myProcesses(page, PAGE_SIZE);
            if (!active()) { return; }
            const receivedPage = loaded.page?.number ?? loaded.number;
            if (typeof receivedPage === "number" && receivedPage !== page) {
                throw new Error("Serwer zwrócił inną stronę procesów. Odśwież listę.");
            }
            const hasMore = hasNextPage(loaded);
            let next: ProcessSummary[];
            try { next = mergeProcessPages(first ? [] : processesRef.current, pageItems(loaded).map(summarizeProcess), hasMore); }
            catch (exception) { moreRef.current = false; setMore(false); throw exception; }
            processesRef.current = next; setProcesses(next);
            initialized.current = true;
            pageRef.current = page; moreRef.current = hasMore; setMore(hasMore);
            setLoadedAt(new Date().toISOString());
        } catch (exception) {
            if (!active()) { return; }
            if (exception instanceof ApiError && [401, 403, 404].includes(exception.status)) {
                processesRef.current = []; setProcesses([]); moreRef.current = false; setMore(false); setLoadedAt(null);
            }
            setError((exception as Error).message);
        } finally {
            if (active()) { busy.current = false; setLoading(false); setRefreshing(false); setLoadingMore(false); }
        }
    }, [client]);

    useFocusEffect(useCallback(() => {
        focused.current = true;
        if (!initialized.current) { void loadPage(true); }
        return () => {
            focused.current = false; generation.current++; busy.current = false;
            setCamera(false); setLoadingMore(false); setRefreshing(false);
        };
    }, [loadPage]));

    useEffect(() => {
        const subscription = AppState.addEventListener("change", (state) => {
            if (state !== "active") { setCamera(false); }
        });
        return () => subscription.remove();
    }, []);

    const refresh = () => { void loadPage(true); };
    const loadMore = () => { void loadPage(false); };

    if (loading) {
        return <ActivityIndicator style={styles.loader} color={colors.primary}/>;
    }

    return (
        <View style={styles.root}>
            <FlatList
                data={visible}
                keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
                ListHeaderComponent={<View style={styles.header}>
                    <Field label="Szukaj w odczytanych procesach" icon="search" placeholder="Numer paczki, nowy numer, proces lub komunikat"
                        value={query} onChangeText={setQuery} onSubmitEditing={() => Keyboard.dismiss()} returnKeyType="search"/>
                    <Button label={camera ? "Zamknij aparat" : "Skanuj numer do wyszukania"} icon="scan" variant="secondary" onPress={() => setCamera((value) => !value)}/>
                    {camera ? <BarcodeCamera height={160} onScan={(code) => { setQuery(normalizeTrackingNumber(code)); setMode("ALL"); setOutcome("ALL"); setCamera(false); Keyboard.dismiss(); }}/> : null}
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pills}>
                        <Chip label="Wszystkie tryby" selected={mode === "ALL"} onPress={() => setMode("ALL")}/>
                        {MODES.map((entry) => <Chip key={entry.mode} label={entry.label} selected={mode === entry.mode} onPress={() => setMode(entry.mode)}/>)}
                    </ScrollView>
                    <View style={styles.pills}>
                        <Chip label="Wszystkie wyniki" selected={outcome === "ALL"} onPress={() => setOutcome("ALL")}/>
                        {(Object.keys(OUTCOME_LABELS) as ProcessOutcome[]).map((value) => <Chip key={value} label={OUTCOME_LABELS[value]} selected={outcome === value} onPress={() => setOutcome(value)}/>)}
                    </View>
                    {filtered ? <Button label="Wyczyść filtry" variant="ghost" onPress={() => { setQuery(""); setMode("ALL"); setOutcome("ALL"); }}/> : null}
                    <Text style={styles.subtitle}>Znaleziono {visible.length} z {processes.length} odczytanych procesów. {more ? "Istnieją starsze strony — pobierz je poniżej, aby rozszerzyć wyszukiwanie." : "Wyniki dotyczą odczytanych stron."}</Text>
                    {loadedAt ? <Text style={styles.time}>Ostatni odczyt: {formatDateTime(loadedAt)}</Text> : null}
                    <Text style={styles.time}>Powrót z operacji zachowuje zakres listy. Odświeżenie zaczyna od najnowszej strony.</Text>
                    {error ? <Banner tone="warning" title="Nie udało się odświeżyć listy procesów" description={`${error}${processes.length ? " Pokazujemy wcześniej odczytane procesy." : ""}`} action={{label: "Odśwież", onPress: refresh}}/> : null}
                    <Button label="Odśwież procesy" icon="refresh" variant="secondary" loading={refreshing} onPress={refresh}/>
                    <ReportButton title="Moje procesy" filename="manager-procesy.txt" disabled={refreshing || loadingMore || Boolean(error) || !loadedAt}
                        message={processListReport(visible, {loadedCount: processes.length, hasMore: more, loadedAt})}/>
                </View>}
                keyExtractor={(item) => item.id}
                renderItem={({item}) => <ProcessRow process={item}/>}
                contentContainerStyle={[styles.list, {paddingBottom: insets.bottom + spacing.lg}]}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary}/>}
                onEndReached={filtered || error ? undefined : loadMore}
                onEndReachedThreshold={0.4}
                ListFooterComponent={<View style={styles.footer}>{more ? <Button label="Pobierz starsze procesy" icon="history" variant="secondary" loading={loadingMore} disabled={refreshing} onPress={loadMore}/> : null}</View>}
                ListEmptyComponent={error ? undefined : (
                    <Text style={styles.empty}>{filtered ? "Brak wyników w odczytanych procesach. Jeśli istnieją starsze strony, pobierz je przyciskiem poniżej." : "Nie masz jeszcze żadnych operacji. Pojawią się tu po wysłaniu skanów."}</Text>
                )}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1, backgroundColor: colors.background},
    loader: {flex: 1, backgroundColor: colors.background},
    header: {gap: spacing.md, marginBottom: spacing.md},
    list: {paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm},
    row: {
        flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md,
        borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
    },
    pressed: {opacity: 0.85, transform: [{scale: 0.985}]},
    rowIcon: {
        width: 44, height: 44, borderRadius: radius.md, backgroundColor: colors.surfaceRaised,
        alignItems: "center", justifyContent: "center",
    },
    rowText: {flex: 1, gap: 4},
    title: {color: colors.text, fontSize: 16, fontWeight: "700"},
    subtitle: {color: colors.textSecondary, fontSize: 14},
    pills: {flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: 2},
    time: {color: colors.textMuted, fontSize: 13},
    footer: {marginVertical: spacing.md},
    empty: {color: colors.textMuted, fontSize: 14, textAlign: "center", marginTop: spacing.xl},
});
