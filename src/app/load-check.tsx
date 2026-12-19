import * as Haptics from "expo-haptics";
import {router, Stack, useFocusEffect} from "expo-router";
import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {ActivityIndicator, Alert, AppState, Keyboard, Platform, ScrollView, StyleSheet, Text, TextInput, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ApiError, ManagerClient} from "../api/client";
import {useTerminal} from "../state/TerminalContext";
import {readJson, writeJson} from "../state/storage";
import {checkCachedLoadScan, checkLoadScan, filterLoadCheckLists, loadCheckReport, loadCheckSummary, loadManifest, readLoadCheckCodes, readLoadManifestCache} from "../terminal/deliveries";
import type {LoadManifest, LoadManifestCache, LoadScan} from "../terminal/deliveries";
import {isTransientSendError} from "../terminal/outbox";
import {normalizeTrackingNumber} from "../terminal/shipmentLookup";
import {BarcodeCamera} from "../ui/BarcodeCamera";
import {ReportButton} from "../ui/ReportButton";
import {Banner, Button, Card, Chip, Disclosure, Field, IconButton, Pill, SectionLabel} from "../ui/components";
import type {BannerTone} from "../ui/components";
import {colors, spacing, typography} from "../ui/theme";

const scanTone = (scan: LoadScan): BannerTone => scan.status === "MATCHED" ? "success"
    : scan.status === "FOREIGN" ? "danger" : "warning";
type LoadList = "missing" | "unexpected" | "matched";
const LIST_LABELS: Record<"all" | LoadList, string> = {all: "Wszystkie", missing: "Braki", unexpected: "Spoza listy", matched: "Zgodne"};

export default function LoadCheckScreen() {
    const {client, user, serverUrl} = useTerminal();
    const day = new Date().toLocaleDateString("sv-SE");
    const storageKey = `terminal.load-check.${JSON.stringify([serverUrl, user?.userId.value, day])}`;
    return client && user ? <LoadCheck key={storageKey} client={client} storageKey={storageKey}/>
        : <Banner tone="warning" title="Zaloguj się, aby sprawdzić załadunek"/>;
}

function LoadCheck({client, storageKey}: {client: ManagerClient; storageKey: string}) {
    const insets = useSafeAreaInsets();
    const [manifest, setManifest] = useState<LoadManifest | null>(null);
    const [scans, setScans] = useState<LoadScan[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [request, setRequest] = useState({revision: 0, verify: false});
    const [verifiedAt, setVerifiedAt] = useState<string | null>(null);
    const [loadedAt, setLoadedAt] = useState("");
    const [cached, setCached] = useState(false);
    const [cacheWarning, setCacheWarning] = useState<string | null>(null);
    const [saveError, setSaveError] = useState(false);
    const [cacheSaveError, setCacheSaveError] = useState(false);
    const [code, setCode] = useState("");
    const [camera, setCamera] = useState(false);
    const [softKeyboard, setSoftKeyboard] = useState(true);
    const [checking, setChecking] = useState(0);
    const [feedback, setFeedback] = useState<{tone: BannerTone; title: string; description?: string} | null>(null);
    const [query, setQuery] = useState("");
    const [listFilter, setListFilter] = useState<"all" | LoadList>("all");
    const [limits, setLimits] = useState({missing: 30, unexpected: 30, matched: 30});
    const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
    const scansRef = useRef<LoadScan[] | null>(null);
    const pending = useRef(new Set<string>());
    const generation = useRef(0);
    const verificationVersion = useRef(0);
    const focused = useRef(false);
    const writes = useRef(Promise.resolve());
    const writeVersion = useRef(0);
    const manifestCache = useRef<LoadManifestCache | null>(null);
    const cacheKey = `${storageKey}.manifest`;
    const lists = useMemo(() => manifest ? filterLoadCheckLists(manifest, scans, query) : {missing: [], unexpected: [], matched: []}, [manifest, scans, query]);
    const shownCount = listFilter === "all" ? lists.missing.length + lists.unexpected.length + lists.matched.length : lists[listFilter].length;
    const resetListView = () => { setQuery(""); setListFilter("all"); setLimits({missing: 30, unexpected: 30, matched: 30}); };
    const showMore = (list: LoadList) => setLimits((previous) => ({...previous, [list]: previous[list] + 30}));

    const invalidateVerification = useCallback(() => {
        verificationVersion.current++;
        setVerifiedAt(null);
    }, []);

    const storeScans = useCallback((next: LoadScan[]) => {
        invalidateVerification();
        scansRef.current = next;
        setScans(next);
        const version = ++writeVersion.current;
        writes.current = writes.current.then(() => writeJson(storageKey, next.map((scan) => scan.code), true))
            .then(() => { if (version === writeVersion.current) { setSaveError(false); } })
            .catch(() => { if (version === writeVersion.current) { setSaveError(true); } });
    }, [storageKey, invalidateVerification]);

    const storeManifest = useCallback((snapshot: LoadManifestCache | null) => {
        writes.current = writes.current.then(() => writeJson(cacheKey, snapshot, true))
            .then(() => setCacheSaveError(false)).catch(() => setCacheSaveError(true));
    }, [cacheKey]);

    useFocusEffect(useCallback(() => {
        focused.current = true;
        return () => {
            focused.current = false;
            invalidateVerification();
            setCamera(false);
        };
    }, [invalidateVerification]));

    useEffect(() => {
        const subscription = AppState.addEventListener("change", (state) => {
            if (state !== "active") {
                invalidateVerification();
                setCamera(false);
            }
        });
        return () => subscription.remove();
    }, [invalidateVerification]);

    const check = useCallback(async (current: LoadManifest, value: string, verifyAssignment = false): Promise<LoadScan> => {
        try {
            return await checkLoadScan(client, current, value, verifyAssignment);
        } catch (exception) {
            return exception instanceof ApiError && exception.status === 404
                ? {code: value, status: "UNKNOWN", message: "Nie znaleziono paczki lub jej dostawy"}
                : {code: value, status: "ERROR", message: `Nie udało się sprawdzić paczki: ${(exception as Error).message}`};
        }
    }, [client]);

    useEffect(() => {
        const currentGeneration = ++generation.current;
        const currentVerification = verificationVersion.current;
        const restore = async () => {
            const [saved, stored] = await Promise.all([
                scansRef.current ? Promise.resolve(scansRef.current.map((scan) => scan.code)) : readJson<unknown>(storageKey, [], true)
                    .catch(() => { throw new Error("Nie udało się odczytać zapisanych skanów. Nie nadpisano danych. Ponów odczyt przed skanowaniem."); }),
                manifestCache.current ? Promise.resolve(manifestCache.current) : readJson<unknown>(cacheKey, null),
            ]);
            const codes = readLoadCheckCodes(saved);
            if (generation.current !== currentGeneration) { return; }
            const savedManifest = readLoadManifestCache(stored);
            let snapshot: LoadManifestCache;
            let fromCache = false;
            try {
                snapshot = {manifest: await loadManifest(client), savedAt: new Date().toISOString()};
            } catch (exception) {
                if (!savedManifest || !isTransientSendError(exception)) {
                    if (generation.current === currentGeneration && exception instanceof ApiError
                        && [401, 403, 404].includes(exception.status)) {
                        manifestCache.current = null;
                        storeManifest(null);
                    }
                    throw exception;
                }
                snapshot = savedManifest;
                fromCache = true;
            }
            const current = snapshot.manifest;
            const restored: LoadScan[] = [];
            for (let index = 0; index < codes.length; index += 10) {
                if (generation.current !== currentGeneration) { return; }
                restored.push(...await Promise.all(codes.slice(index, index + 10).map((value) =>
                    fromCache ? checkCachedLoadScan(current, value) : check(current, value, request.verify))));
            }
            if (generation.current !== currentGeneration) {
                return;
            }
            scansRef.current = restored;
            setScans(restored);
            setManifest(current);
            manifestCache.current = snapshot;
            setCached(fromCache);
            setCacheWarning(fromCache ? request.verify
                ? "Nie udało się potwierdzić załadunku online. Skany zachowano. Po odzyskaniu połączenia ponownie sprawdź załadunek przed wyjazdem."
                : "Lista może nie uwzględniać ostatnich zmian przypisania. Możesz dalej skanować, ale przed wyjazdem wymagane jest sprawdzenie online."
                : null);
            setLoadedAt(new Date(snapshot.savedAt).toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit"}));
            if (!fromCache) {
                storeManifest(snapshot);
            }
            if (!fromCache && request.verify && focused.current && AppState.currentState === "active"
                && currentVerification === verificationVersion.current && loadCheckSummary(current, restored).ready) {
                setVerifiedAt(new Date().toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit", second: "2-digit"}));
            }
        };
        restore()
            .catch((exception: Error) => {
                if (generation.current === currentGeneration) {
                    setError(exception instanceof ApiError && exception.status === 404
                        ? "Nie można pobrać pełnej listy załadunku. Sprawdź przypisanie konta do kuriera i dostępność paczek."
                        : isTransientSendError(exception)
                            ? "Serwer jest niedostępny i nie ma zapisanej listy dostaw na dziś. Po odzyskaniu połączenia wybierz „Odśwież dostawy”."
                        : exception.message);
                }
            })
            .finally(() => {
                if (generation.current === currentGeneration) {
                    setLoading(false);
                }
            });
        return () => { generation.current = currentGeneration + 1; };
    }, [client, storageKey, cacheKey, request, check, storeManifest]);

    const refresh = (verify = false) => {
        if (pending.current.size) {
            return;
        }
        setLoading(true);
        invalidateVerification();
        setError(null);
        setFeedback(null);
        setCamera(false);
        setRequest((previous) => ({revision: previous.revision + 1, verify}));
    };

    const scan = async (value: string, retry = false) => {
        if (!manifest || loading || error) {
            return;
        }
        const normalized = normalizeTrackingNumber(value);
        if (!normalized) {
            return;
        }
        const previous = scansRef.current?.find((entry) => entry.code === normalized);
        if (pending.current.has(normalized) || (previous && previous.status !== "ERROR" && !retry)) {
            setFeedback({tone: "warning", title: "Już zeskanowano", description: normalized});
            return;
        }
        const currentGeneration = generation.current;
        invalidateVerification();
        pending.current.add(normalized);
        setChecking(pending.current.size);
        setFeedback({tone: "info", title: "Sprawdzanie paczki…", description: normalized});
        storeScans([{code: normalized, status: "ERROR", message: "Skan oczekuje na sprawdzenie paczki"},
            ...(scansRef.current || []).filter((entry) => entry.code !== normalized)]);
        const result = cached && !retry ? checkCachedLoadScan(manifest, normalized)
            : await check(manifest, normalized, retry || previous?.status === "ERROR");
        pending.current.delete(normalized);
        if (currentGeneration !== generation.current) {
            return;
        }
        storeScans([result, ...(scansRef.current || []).filter((entry) => entry.code !== normalized)]);
        setChecking(pending.current.size);
        setFeedback({tone: scanTone(result), title: result.message, description: normalized});
        Haptics.notificationAsync(result.status === "MATCHED"
            ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error).catch(() => undefined);
    };

    const submit = () => {
        void scan(code);
        setCode("");
        setSoftKeyboard(false);
        Keyboard.dismiss();
        if (Platform.OS !== "ios") {
            inputRef.current?.focus();
        }
    };

    const reset = () => {
        const restart = () => {
            if (pending.current.size) {
                return;
            }
            storeScans([]);
            resetListView();
            refresh();
        };
        const message = "Usuniemy wszystkie zapisane skany tej kontroli i ponownie pobierzemy przypisane dostawy.";
        if (Platform.OS === "web") { if (window.confirm(message)) { restart(); } }
        else { Alert.alert("Rozpocząć kontrolę od nowa?", message, [
            {text: "Anuluj", style: "cancel"},
            {text: "Rozpocznij od nowa", style: "destructive", onPress: restart},
        ]); }
    };

    const summary = manifest ? loadCheckSummary(manifest, scans) : null;

    return (
        <View style={styles.root}>
        <Stack.Screen options={{headerRight: () => <IconButton icon="refresh" label="Odśwież dostawy" disabled={checking > 0 || loading} onPress={() => refresh()}/>}}/>
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={[styles.content, {paddingBottom: spacing.xl}]}>
            <Text style={styles.hint}>Zeskanuj paczki do auta. Porównamy je z przypisanymi dostawami; palety sprawdzisz osobno.</Text>
            {saveError ? <Banner tone="danger" title="Skany nie zostały zapisane na urządzeniu"
                description="Są dostępne na tym ekranie. Ponów zapis przed wyjściem; po zamknięciu aplikacji mogą zniknąć."
                action={{label: "Ponów zapis", onPress: () => storeScans(scansRef.current || [])}}/> : null}
            {cacheSaveError ? <Banner tone="warning" title="Nie zaktualizowano kopii offline"
                description="Kopia w pamięci urządzenia może być nieaktualna. Bieżące dane są dostępne na tym ekranie."
                action={{label: "Ponów zapis listy", onPress: () => storeManifest(manifestCache.current)}}/> : null}
            {loading ? <ActivityIndicator color={colors.primary}/> : error ? (
                <View style={styles.error}>
                    <Banner tone="danger" title="Nie można sprawdzić załadunku" description={error}/>
                    <Button label="Rozpocznij kontrolę od nowa" variant="ghost" disabled={checking > 0} onPress={reset}/>
                </View>
            ) : manifest && summary ? (
                <>
                    {cached ? <Banner tone="warning" title={`Praca na zapisanej liście z ${loadedAt}`} description={cacheWarning}/>: null}
                    <Card>
                        <SectionLabel>Załadunek paczek</SectionLabel>
                        <View style={styles.progressHeading}><Text style={styles.progressValue}>{summary.loaded}<Text style={styles.progressTotal}> / {manifest.parcels.length}</Text></Text><Text style={styles.hint}>na liście</Text></View>
                        <View style={styles.progressTrack}><View style={[styles.progressFill, {width: `${manifest.parcels.length ? Math.min(100, summary.loaded / manifest.parcels.length * 100) : 0}%`} ]}/></View>
                        <View style={styles.pills}><Pill tone={summary.missing.length ? "warning" : "neutral"} label={`Braki: ${summary.missing.length}`}/><Pill tone={summary.unexpected.length ? "danger" : "neutral"} label={`Spoza listy: ${summary.unexpected.length}`}/></View>
                    </Card>
                    {checking ? <Banner tone="info" title="Sprawdzanie paczek…" description={`Pozostało: ${checking}`}/>
                        : summary.missing.length || summary.unexpected.length ? <Banner tone="warning" title="Załadunek wymaga sprawdzenia" description={`Brakuje ${summary.missing.length} paczek. Spoza listy: ${summary.unexpected.length}.`}/>
                        : !manifest.parcels.length ? <Banner tone="info" title="Brak paczek do załadunku" description="Nie masz otwartych dostaw paczek. Możesz sprawdzić zeskanowane kody."/>
                        : verifiedAt ? <Banner tone="success" title="Załadunek sprawdzony przed wyjazdem" description={`Potwierdzono przypisanie wszystkich paczek na serwerze o ${verifiedAt}.`}/>
                        : <Banner tone="info" title={cached ? "Paczki zgodne z zapisaną listą" : "Wszystkie paczki zeskanowane"} description="Wybierz „Sprawdź przed wyjazdem”, aby potwierdzić aktualne przypisanie paczek na serwerze."/>}
                    {camera ? <BarcodeCamera onScan={(value) => { void scan(value); }}/>: null}
                    <View style={styles.scanRow}>
                        <View style={styles.input}>
                            <Field label="Numer paczki" inputRef={inputRef} value={code} onChangeText={setCode}
                                   placeholder="Zeskanuj lub wpisz numer" onSubmitEditing={submit} submitBehavior="submit"
                                   showSoftInputOnFocus={softKeyboard && !camera}
                                   onPressIn={() => {
                                       if (!softKeyboard) {
                                           setSoftKeyboard(true);
                                           inputRef.current?.blur();
                                           setTimeout(() => inputRef.current?.focus(), 50);
                                       }
                                   }}/>
                        </View>
                        <IconButton icon="camera" label={camera ? "Wyłącz aparat" : "Skanuj aparatem"} tone={camera ? "primary" : "neutral"}
                                    onPress={() => { Keyboard.dismiss(); setCamera(!camera); }}/>
                    </View>
                    <Button label="Sprawdź paczkę" icon="scan" onPress={submit} disabled={!code.trim()}/>
                    {feedback ? <Banner {...feedback}/> : null}
                    <Disclosure title="Raport i opcje kontroli" hint={loadedAt ? `Lista dostaw z ${loadedAt}` : undefined}>
                    <ReportButton title="Kontrola załadunku" filename="manager-zaladunek.txt" disabled={checking > 0}
                                  message={loadCheckReport(manifest, scans, {cached, loadedAt, verifiedAt})}/>
                    <Text style={styles.hint}>Raport obejmuje całą kontrolę, niezależnie od filtrów listy.</Text>
                        <Button label="Odśwież przypisane dostawy" icon="refresh" variant="secondary" disabled={checking > 0} onPress={() => refresh()}/>
                    </Disclosure>
                    <Field label="Szukaj na listach kontroli" icon="search" placeholder="Numer, odbiorca, adres lub komunikat" value={query}
                        onChangeText={(value) => { setQuery(value); setLimits({missing: 30, unexpected: 30, matched: 30}); }}/>
                    <View style={styles.pills}>
                        {(Object.keys(LIST_LABELS) as ("all" | LoadList)[]).map((list) => <Chip key={list} label={LIST_LABELS[list]} selected={listFilter === list}
                            onPress={() => { setListFilter(list); setLimits({missing: 30, unexpected: 30, matched: 30}); }}/>) }
                    </View>
                    {query.trim() || listFilter !== "all" ? <Button label="Wyczyść filtry listy" variant="ghost" onPress={resetListView}/> : null}
                    {!shownCount ? <Text style={styles.hint}>Brak pozycji pasujących do wybranych filtrów.</Text> : null}
                    {(listFilter === "all" || listFilter === "unexpected") && lists.unexpected.length ? (
                        <Card>
                            <SectionLabel>{`Spoza listy (${lists.unexpected.length}/${summary.unexpected.length})`}</SectionLabel>
                            <Text style={styles.hint}>{cached
                                ? "Te paczki wymagają sprawdzenia online. Po odzyskaniu połączenia odśwież dostawy."
                                : "Usuń nieprawidłowe paczki z auta, następnie usuń ich skany. Jeśli przypisanie się zmieniło lub wystąpił błąd, ponów sprawdzenie."}</Text>
                            {lists.unexpected.slice(0, limits.unexpected).map((entry) => (
                                <View key={entry.code} style={styles.parcel}>
                                    <Text selectable style={styles.code}>{entry.code}</Text>
                                    <Text style={{color: entry.status === "FOREIGN" ? colors.dangerText : colors.warningText}}>{entry.message}</Text>
                                    <Button label="Sprawdź przesyłkę" icon="package" variant="secondary" disabled={checking > 0}
                                        onPress={() => router.push({pathname: "/shipment-lookup", params: {code: entry.code}})}/>
                                    <Button label="Ponów sprawdzenie" icon="refresh" variant="secondary" disabled={checking > 0}
                                            onPress={() => { void scan(entry.code, true); }}/>
                                    <Button label={`Usuń skan ${entry.code}`} icon="trash" variant="ghost" disabled={checking > 0}
                                            onPress={() => { storeScans((scansRef.current || []).filter((scan) => scan.code !== entry.code)); setFeedback(null); }}/>
                                </View>
                            ))}
                            {lists.unexpected.length > limits.unexpected ? <Button label={`Pokaż kolejne (pozostało ${lists.unexpected.length - limits.unexpected})`}
                                variant="ghost" onPress={() => showMore("unexpected")}/> : null}
                        </Card>
                    ) : null}
                    {(listFilter === "all" || listFilter === "missing") && lists.missing.length ? <Card>
                        <SectionLabel>{`Brakujące paczki (${lists.missing.length}/${summary.missing.length})`}</SectionLabel>
                        {lists.missing.slice(0, limits.missing).map((parcel) => (
                            <View key={parcel.trackingNumber} style={styles.parcel}>
                                <Text selectable style={styles.code}>{parcel.trackingNumber}</Text>
                                {parcel.recipient ? <Text style={styles.text}>{parcel.recipient}</Text> : null}
                                {parcel.address ? <Text style={styles.hint}>{parcel.address}</Text> : null}
                                <Button label="Otwórz dostawę" icon="package" variant="secondary" disabled={checking > 0}
                                    onPress={() => router.push({pathname: "/delivery", params: {deliveryId: parcel.deliveryId}})}/>
                                <Button label="Zgłoś brak paczki" icon="alert" variant="secondary" disabled={checking > 0}
                                    onPress={() => router.push({pathname: "/shipment-incidents", params: {code: parcel.trackingNumber, category: "MISSING"}})}/>
                            </View>
                        ))}
                        {lists.missing.length > limits.missing ? <Button label={`Pokaż kolejne (pozostało ${lists.missing.length - limits.missing})`}
                            variant="ghost" onPress={() => showMore("missing")}/> : null}
                    </Card> : null}
                    {(listFilter === "all" || listFilter === "matched") && lists.matched.length ? (
                        <Card>
                            <SectionLabel>{`Zgodne skany (${lists.matched.length}/${summary.loaded})`}</SectionLabel>
                            {lists.matched.slice(0, limits.matched).map((entry) => (
                                <View key={entry.code} style={styles.scannedRow}>
                                    <Text selectable style={[styles.code, styles.input]}>{entry.code}</Text>
                                    <IconButton icon="package" label={`Sprawdź paczkę ${entry.code}`} disabled={checking > 0}
                                        onPress={() => router.push({pathname: "/shipment-lookup", params: {code: entry.code}})}/>
                                    <IconButton icon="trash" label={`Usuń skan ${entry.code}`} disabled={checking > 0}
                                                onPress={() => { storeScans((scansRef.current || []).filter((scan) => scan.code !== entry.code)); setFeedback(null); }}/>
                                </View>
                            ))}
                            {lists.matched.length > limits.matched ? <Button label={`Pokaż kolejne (pozostało ${lists.matched.length - limits.matched})`}
                                variant="ghost" onPress={() => showMore("matched")}/> : null}
                        </Card>
                    ) : null}
                    <Button label="Rozpocznij od nowa" variant="ghost" disabled={checking > 0} onPress={reset}/>
                </>
            ) : null}
        </ScrollView>
        {manifest && summary && !error ? <View style={[styles.footer, {paddingBottom: Math.max(insets.bottom, spacing.md)}]}>
            <Button label={request.verify && loading ? "Sprawdzanie przypisania…" : "Sprawdź przed wyjazdem"} icon="check" loading={loading} disabled={checking > 0 || !scans.length} onPress={() => refresh(true)}/>
        </View> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1, backgroundColor: colors.background},
    progressHeading: {flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: spacing.md}, progressValue: {color: colors.text, fontSize: 38, fontWeight: "600", letterSpacing: -1}, progressTotal: {color: colors.textMuted, fontSize: 22}, progressTrack: {height: 6, borderRadius: 3, backgroundColor: colors.surfaceRaised, overflow: "hidden"}, progressFill: {height: 6, backgroundColor: colors.primary, borderRadius: 3},
    footer: {padding: spacing.lg, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface},
    content: {padding: spacing.lg, gap: spacing.lg},
    error: {gap: spacing.md},
    hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19},
    text: {color: colors.text, fontSize: 14},
    code: {...typography.code, color: colors.text, fontSize: 15, fontWeight: "700"},
    pills: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    scanRow: {flexDirection: "row", alignItems: "flex-end", gap: spacing.sm},
    input: {flex: 1},
    parcel: {borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.md, gap: spacing.sm},
    scannedRow: {flexDirection: "row", alignItems: "center", gap: spacing.sm},
});
