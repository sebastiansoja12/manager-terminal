import * as Haptics from "expo-haptics";
import {router, useFocusEffect, useLocalSearchParams} from "expo-router";
import React, {useCallback, useEffect, useRef, useState} from "react";
import {Alert, AppState, Keyboard, Platform, ScrollView, StyleSheet, Text, TextInput, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ApiError, ManagerClient} from "../api/client";
import {useTerminal} from "../state/TerminalContext";
import {readJson, writeJson} from "../state/storage";
import {loadPalletManifest, palletCheckReport, palletCheckSummary, readPalletCheckDraft, readPalletManifestCache} from "../terminal/pallet";
import type {PalletCheckDraft, PalletManifest, PalletManifestCache} from "../terminal/pallet";
import {isTransientSendError} from "../terminal/outbox";
import {normalizeTrackingNumber} from "../terminal/shipmentLookup";
import {BarcodeCamera} from "../ui/BarcodeCamera";
import {ReportButton} from "../ui/ReportButton";
import {Banner, Button, Card, Field, IconButton, Pill, SectionLabel} from "../ui/components";
import type {BannerTone} from "../ui/components";
import {colors, spacing} from "../ui/theme";

export default function PalletCheckScreen() {
    const {client, user, serverUrl} = useTerminal();
    const {code: incomingCode} = useLocalSearchParams<{code?: string}>();
    const initialCode = normalizeTrackingNumber(incomingCode);
    const storageKey = `terminal.pallet-check.${JSON.stringify([serverUrl, user?.userId.value, new Date().toLocaleDateString("sv-SE")])}`;
    return client && user ? <PalletCheck key={`${storageKey}.${initialCode || ""}`} client={client} storageKey={storageKey} initialCode={initialCode}/>
        : <Banner tone="warning" title="Zaloguj się, aby sprawdzić paletę"/>;
}

function PalletCheck({client, storageKey, initialCode}: {client: ManagerClient; storageKey: string; initialCode?: string}) {
    const insets = useSafeAreaInsets();
    const [draft, setDraft] = useState<PalletCheckDraft>({palletCode: "", codes: []});
    const draftRef = useRef(draft);
    const [manifest, setManifest] = useState<PalletManifest | null>(null);
    const [palletCode, setPalletCode] = useState("");
    const [code, setCode] = useState("");
    const [busy, setBusy] = useState(true);
    const busyRef = useRef(true);
    const [error, setError] = useState<string | null>(null);
    const [saveError, setSaveError] = useState(false);
    const [readError, setReadError] = useState<string | null>(null);
    const [cached, setCached] = useState(false);
    const [cacheSaveError, setCacheSaveError] = useState(false);
    const [feedback, setFeedback] = useState<{tone: BannerTone; title: string; description: string} | null>(null);
    const [camera, setCamera] = useState<"pallet" | "parcel" | null>(null);
    const [softKeyboard, setSoftKeyboard] = useState(true);
    const [loadedAt, setLoadedAt] = useState("");
    const [verifiedAt, setVerifiedAt] = useState<string | null>(null);
    const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
    const writes = useRef(Promise.resolve());
    const writeVersion = useRef(0);
    const cacheRef = useRef<PalletManifestCache | null>(null);
    const cacheKey = `${storageKey}.manifest`;
    const generation = useRef(0);
    const focused = useRef(false);
    const version = useRef(0);
    const restored = useRef(false);

    const invalidate = useCallback(() => { version.current++; setVerifiedAt(null); }, []);
    const store = useCallback((next: PalletCheckDraft) => {
        draftRef.current = next;
        setDraft(next);
        invalidate();
        const current = ++writeVersion.current;
        writes.current = writes.current.then(() => writeJson(storageKey, next, true))
            .then(() => { if (current === writeVersion.current) { setSaveError(false); } })
            .catch(() => { if (current === writeVersion.current) { setSaveError(true); } });
    }, [storageKey, invalidate]);

    const storeCache = useCallback((snapshot: PalletManifestCache | null) => {
        writes.current = writes.current.then(() => writeJson(cacheKey, snapshot, true))
            .then(() => setCacheSaveError(false)).catch(() => setCacheSaveError(true));
    }, [cacheKey]);

    const load = useCallback(async (number: string, verify = false) => {
        busyRef.current = true;
        setBusy(true);
        setCamera(null);
        setError(null);
        setFeedback(null);
        invalidate();
        const currentVersion = version.current;
        const current = ++generation.current;
        try {
            const stored = readPalletManifestCache(cacheRef.current || await readJson<unknown>(cacheKey, null), number);
            const requireCurrent = () => { if (current !== generation.current || !focused.current) { throw new Error("Odczyt przerwany"); } };
            let snapshot: PalletManifestCache;
            let fromCache = false;
            try {
                const loaded = await loadPalletManifest({
                    palletByTrackingNumber: async (code) => { requireCurrent(); return client.palletByTrackingNumber(code); },
                    shipmentById: async (id) => { requireCurrent(); return client.shipmentById(id); },
                }, number);
                const fresh = readPalletManifestCache({manifest: loaded, savedAt: new Date().toISOString()}, number);
                if (!fresh) { throw new Error("Nie potwierdzono kompletności danych palety."); }
                snapshot = fresh;
            } catch (exception) {
                if (current === generation.current && focused.current && exception instanceof ApiError && [401, 403, 404].includes(exception.status)) {
                    cacheRef.current = null; storeCache(null);
                }
                if (!stored || !isTransientSendError(exception)) { throw exception; }
                snapshot = stored; fromCache = true;
            }
            if (current !== generation.current || !focused.current) { return; }
            const loaded = snapshot.manifest;
            if (draftRef.current.palletCode !== number) { store({palletCode: number, codes: []}); }
            setPalletCode(number);
            setManifest(loaded);
            cacheRef.current = snapshot; setCached(fromCache);
            if (!fromCache) { storeCache(snapshot); }
            const at = new Date(snapshot.savedAt).toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit", second: "2-digit"});
            setLoadedAt(at);
            if (!fromCache && verify && currentVersion === version.current && AppState.currentState === "active"
                && palletCheckSummary(loaded, draftRef.current.codes).ready) { setVerifiedAt(at); }
        } catch (exception) {
            if (current === generation.current && focused.current) {
                setManifest(null);
                setError((exception as Error).message);
            }
        } finally {
            if (current === generation.current) { busyRef.current = false; setBusy(false); }
        }
    }, [client, invalidate, store, cacheKey, storeCache]);

    const restore = useCallback(async () => {
        const current = ++generation.current;
        busyRef.current = true; setBusy(true); setReadError(null);
        try {
            const incomingCode = !restored.current && initialCode ? normalizeTrackingNumber(initialCode) : "";
            const saved = restored.current ? draftRef.current : readPalletCheckDraft(await readJson<unknown>(storageKey, null, true));
            if (!focused.current || current !== generation.current) { return; }
            restored.current = true;
            draftRef.current = saved;
            setDraft(saved);
            setPalletCode(incomingCode || saved.palletCode);
            if (incomingCode && incomingCode !== saved.palletCode) {
                // Opening a delivery must not silently discard a different pallet's saved scans.
                busyRef.current = false; setBusy(false);
            } else if (saved.palletCode) { await load(saved.palletCode); }
            else { busyRef.current = false; setBusy(false); }
        } catch (exception) {
            if (focused.current && current === generation.current) {
                setReadError(`Nie odczytano zapisanych skanów. Nie nadpisano kontroli. ${(exception as Error).message}`);
                busyRef.current = false; setBusy(false);
            }
        }
    }, [storageKey, load, initialCode]);

    useFocusEffect(useCallback(() => {
        focused.current = true;
        void restore();
        return () => {
            focused.current = false;
            generation.current++;
            invalidate();
            setCamera(null);
        };
    }, [restore, invalidate]));

    useEffect(() => {
        const subscription = AppState.addEventListener("change", (state) => { if (state !== "active") { invalidate(); setCamera(null); } });
        return () => subscription.remove();
    }, [invalidate]);

    const openPallet = (value: string) => {
        const number = normalizeTrackingNumber(value);
        if (!number || busyRef.current || readError) { return; }
        setCamera(null);
        const proceed = () => { void load(number); };
        if (draftRef.current.codes.length && number !== draftRef.current.palletCode) {
            const message = "Po pobraniu innej palety rozpoczniesz nową kontrolę. Dotychczasowe skany zostaną usunięte.";
            if (Platform.OS === "web") { if (window.confirm(message)) { proceed(); } }
            else { Alert.alert("Zmienić paletę?", message, [{text: "Anuluj", style: "cancel"}, {text: "Zmień", onPress: proceed}]); }
        } else { proceed(); }
    };
    const clearUnreadableDraft = () => {
        const clear = () => {
            if (busyRef.current) { return; }
            restored.current = true; store({palletCode: "", codes: []});
            setReadError(null); setError(null); setManifest(null); setPalletCode(initialCode || "");
        };
        const message = "Zastąpimy nieodczytaną kontrolę pustą listą skanów. Dotychczasowe skany tej kontroli zostaną usunięte.";
        if (Platform.OS === "web") { if (window.confirm(message)) { clear(); } }
        else { Alert.alert("Rozpocząć pustą kontrolę?", message, [{text: "Anuluj", style: "cancel"}, {text: "Rozpocznij od nowa", style: "destructive", onPress: clear}]); }
    };

    const scan = (value: string) => {
        if (!manifest || busyRef.current || error) { return; }
        const number = normalizeTrackingNumber(value);
        if (!number) { return; }
        if (number === normalizeTrackingNumber(manifest.pallet.trackingNumber)) {
            setFeedback({tone: "warning", title: "To numer kontrolowanej palety", description: "Zeskanuj etykietę paczki."});
            return;
        }
        if (draftRef.current.codes.includes(number)) {
            setFeedback({tone: "warning", title: "Już zeskanowano", description: number});
            return;
        }
        store({...draftRef.current, codes: [number, ...draftRef.current.codes]});
        const matched = manifest.trackingNumbers.includes(number);
        setFeedback({tone: matched ? cached ? "info" : "success" : "danger",
            title: matched ? cached ? "Paczka zgodna z zapisaną listą offline" : "Paczka zgodna z listą palety"
                : cached ? "Paczka spoza zapisanej listy offline" : "Paczka spoza listy palety", description: number});
        void Haptics.notificationAsync(matched ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error).catch(() => undefined);
    };
    const submit = () => {
        scan(code); setCode(""); setSoftKeyboard(false); Keyboard.dismiss();
        if (Platform.OS !== "ios") { inputRef.current?.focus(); }
    };
    const summary = manifest ? palletCheckSummary(manifest, draft.codes) : null;

    return (
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}>
            {readError ? <>
                <Banner tone="danger" title="Nie odczytano kontroli palety" description={readError} action={{label: "Ponów odczyt", onPress: () => { void restore(); }}}/>
                <Button label="Rozpocznij pustą kontrolę" variant="ghost" disabled={busy} onPress={clearUnreadableDraft}/>
            </> : null}
            <Card>
                <SectionLabel>Kontrola zawartości palety</SectionLabel>
                <Field label="Numer palety" value={palletCode} onChangeText={setPalletCode} editable={!busy && !readError} onSubmitEditing={() => openPallet(palletCode)}/>
                <Button label="Pobierz listę paczek" icon="search" loading={busy} disabled={!palletCode.trim() || Boolean(readError)} onPress={() => openPallet(palletCode)}/>
                <Button label={camera === "pallet" ? "Zamknij aparat" : "Skanuj paletę aparatem"} icon="scan" variant="secondary" disabled={busy || Boolean(readError)}
                        onPress={() => setCamera(camera === "pallet" ? null : "pallet")}/>
                {camera === "pallet" ? <BarcodeCamera onScan={openPallet}/> : null}
                <Text style={styles.hint}>Porównanie skanów z listą w systemie. Kontrola nie zmienia zawartości ani statusu palety.</Text>
                {!manifest && draft.codes.length ? <Text style={styles.hint}>Zachowano {draft.codes.length} skanów palety {draft.palletCode}. Pobranie innej palety wymaga potwierdzenia zmiany.</Text> : null}
            </Card>
            {error ? <Banner tone="danger" title="Nie udało się pobrać pełnej listy palety" description={`${error} Skany zachowano. Ponów pobranie, aby kontynuować.`}/> : null}
            {saveError ? <Banner tone="warning" title="Nie udało się zapisać skanów na urządzeniu" description="Skany są na tym ekranie. Ponów zapis przed wyjściem."
                                   action={{label: "Ponów zapis", onPress: () => store(draftRef.current)}}/> : null}
            {cacheSaveError ? <Banner tone="warning" title="Nie zaktualizowano listy offline" description="Bieżąca lista jest na ekranie. Zapisana kopia może być nieaktualna lub niedostępna."
                action={{label: "Ponów zapis listy", onPress: () => storeCache(cacheRef.current)}}/> : null}
            {manifest && summary ? <>
                {cached ? <Banner tone="warning" title={`Kontrola offline — lista z ${loadedAt}`}
                    description="Skany porównujemy z zapisaną listą z dzisiaj. Nie uzyskano aktualnego potwierdzenia serwera. Po odzyskaniu połączenia odśwież listę i sprawdź zawartość online."/> : null}
                <Card>
                    <Text style={styles.title}>{manifest.pallet.trackingNumber}</Text>
                    <Button label="Dane i historia palety" icon="history" variant="secondary" disabled={busy}
                            onPress={() => router.push({pathname: "/pallet-lookup", params: {code: manifest.pallet.trackingNumber}})}/>
                    <Text style={styles.hint}>Status: {manifest.pallet.palletStatus} · Lista z {loadedAt}</Text>
                    {manifest.pallet.sealNumber ? <Text style={styles.text}>Plomba: {manifest.pallet.sealNumber}</Text> : null}
                    {!manifest.pallet.loadable ? <Banner tone="warning" title={cached ? "Blokada załadunku według zapisanej listy" : "System nie zezwala na załadunek palety"}
                        description={manifest.pallet.loadBlockReason || "Sprawdź stan palety w systemie."}/> : null}
                    <View style={styles.pills}>
                        <Pill label={`Zgodne: ${summary.matched}/${manifest.trackingNumbers.length}`} tone={cached ? "neutral" : "success"}/>
                        <Pill label={`Braki: ${summary.missing.length}`} tone={summary.missing.length ? "warning" : "neutral"}/>
                        <Pill label={`Spoza palety: ${summary.extra.length}`} tone={summary.extra.length ? "danger" : "neutral"}/>
                    </View>
                    <Field inputRef={inputRef} label="Skan paczki" value={code} onChangeText={setCode} onSubmitEditing={submit} editable={!busy}
                           showSoftInputOnFocus={softKeyboard} blurOnSubmit={false}/>
                    <Button label="Dodaj skan" icon="scan" disabled={busy || !code.trim()} onPress={submit}/>
                    <Button label="Pokaż klawiaturę" variant="ghost" disabled={busy} onPress={() => { setSoftKeyboard(true); inputRef.current?.focus(); }}/>
                    <Button label={camera === "parcel" ? "Zamknij aparat" : "Skanuj paczki aparatem"} icon="scan" variant="secondary" disabled={busy}
                            onPress={() => setCamera(camera === "parcel" ? null : "parcel")}/>
                    {camera === "parcel" ? <BarcodeCamera onScan={scan}/> : null}
                    {feedback ? <Banner {...feedback}/> : null}
                </Card>
                {verifiedAt ? <Banner tone="success" title={`Zawartość zgodna — sprawdzono o ${verifiedAt}`} description="Wszystkie paczki z aktualnie pobranej listy zeskanowano. Wynik dotyczy zawartości; nie stanowi zgody na załadunek."/>
                    : <Banner tone="info" title={summary.ready ? "Zeskanowano wszystkie paczki z listy" : manifest.trackingNumbers.length ? "Kontrola w toku" : "Paleta jest pusta"}
                        description="Po zakończeniu skanowania odśwież listę i sprawdź zawartość online."/>}
                <Button label="Odśwież listę i sprawdź" icon="refresh" loading={busy} onPress={() => { void load(draft.palletCode, true); }}/>
                <ReportButton title="Kontrola palety" filename="manager-paleta.txt" disabled={busy}
                              message={palletCheckReport(manifest, draft.codes, {loadedAt, verifiedAt, cached})}/>
                <Card>
                    <SectionLabel>{`Brakujące paczki (${summary.missing.length})`}</SectionLabel>
                    {summary.missing.map((number) => <View key={number} style={styles.rowText}>
                        <Text selectable style={styles.text}>{number}</Text>
                        <Button label="Zgłoś brak paczki" icon="alert" variant="secondary" disabled={busy}
                            onPress={() => router.push({pathname: "/shipment-incidents", params: {code: number, category: "MISSING"}})}/>
                    </View>)}
                    {!summary.missing.length ? <Text style={styles.hint}>Brak brakujących paczek na pobranej liście.</Text> : null}
                </Card>
            </> : null}
            {draft.codes.length ? <Card>
                <SectionLabel>{`Skany (${draft.codes.length})`}</SectionLabel>
                {draft.codes.map((number) => <View key={number} style={styles.row}>
                    <View style={styles.rowText}>
                        <Text selectable style={styles.text}>{number}</Text>
                        <Text style={styles.hint}>{manifest ? manifest.trackingNumbers.includes(number)
                            ? cached ? "Zgodna z zapisaną listą offline" : "Zgodna"
                            : cached ? "Spoza zapisanej listy offline" : "Spoza listy palety" : "Oczekuje na pobranie listy palety"}</Text>
                    </View>
                    <IconButton icon="trash" label={`Usuń skan ${number}`} disabled={busy}
                                onPress={() => store({...draftRef.current, codes: draftRef.current.codes.filter((entry) => entry !== number)})}/>
                </View>)}
            </Card> : null}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    content: {padding: spacing.lg, gap: spacing.lg},
    title: {color: colors.text, fontSize: 20, fontWeight: "800"},
    text: {color: colors.text, fontSize: 14},
    hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19},
    pills: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    row: {flexDirection: "row", alignItems: "center", gap: spacing.sm},
    rowText: {flex: 1, gap: spacing.xs},
});
