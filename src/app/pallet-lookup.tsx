import {router, useFocusEffect, useLocalSearchParams} from "expo-router";
import React, {useCallback, useMemo, useRef, useState} from "react";
import {FlatList, Keyboard, Linking, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ManagerClient} from "../api/client";
import {useTerminal} from "../state/TerminalContext";
import {formatPalletWeight, loadPalletContents, PALLET_EVENT_LABELS, PALLET_STATUS_LABELS, palletShipmentIds} from "../terminal/pallet";
import type {PalletContent, PalletDetails, PalletHistoryEntry} from "../terminal/pallet";
import {formatDateTime, normalizeTrackingNumber} from "../terminal/shipmentLookup";
import {BarcodeCamera} from "../ui/BarcodeCamera";
import {Banner, Button, Card, Field, Pill, SectionLabel} from "../ui/components";
import {colors, spacing} from "../ui/theme";
import {roleAllowsMode} from "../terminal/roles";

export default function PalletLookupScreen() {
    const {client, user, serverUrl} = useTerminal();
    const {code} = useLocalSearchParams<{code?: string}>();
    const initialCode = normalizeTrackingNumber(code);
    return client && user ? <PalletWorkspace key={JSON.stringify([serverUrl, user.userId.value, initialCode])} client={client} initialCode={initialCode}/>
        : <Banner tone="warning" title="Zaloguj się, aby sprawdzić paletę"/>;
}
function PalletWorkspace({client, initialCode}: {client: ManagerClient; initialCode?: string}) {
    const insets = useSafeAreaInsets();
    const {addScan, user} = useTerminal();
    const [code, setCode] = useState(initialCode || "");
    const codeRef = useRef(initialCode || "");
    const [pallet, setPallet] = useState<PalletDetails | null>(null);
    const [contents, setContents] = useState<PalletContent[]>([]);
    const [history, setHistory] = useState<PalletHistoryEntry[]>([]);
    const [historyLimit, setHistoryLimit] = useState(20);
    const [query, setQuery] = useState("");
    const [loading, setLoading] = useState(false);
    const [camera, setCamera] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [historyError, setHistoryError] = useState<string | null>(null);
    const [contentError, setContentError] = useState<string | null>(null);
    const focused = useRef(false);
    const generation = useRef(0);
    const load = useCallback(async (value: string) => {
        const number = normalizeTrackingNumber(value);
        if (!number) { return; }
        codeRef.current = number;
        const current = ++generation.current;
        const active = () => focused.current && generation.current === current;
        setCode(number); setLoading(true); setCamera(false); setError(null); setPallet(null);
        setContents([]); setHistory([]); setHistoryError(null); setContentError(null); setQuery(""); setHistoryLimit(20);
        try {
            const loaded = await client.palletByTrackingNumber(number);
            palletShipmentIds(loaded);
            if (!active()) { return; }
            setPallet(loaded);
            const [rows, events] = await Promise.allSettled([
                loadPalletContents({shipmentById: (id) => {
                    if (!active()) { return Promise.reject(new Error("Odczyt przerwany")); }
                    return client.shipmentById(id);
                }}, loaded), client.palletHistory(loaded.palletId),
            ]);
            if (!active()) { return; }
            if (rows.status === "fulfilled") { setContents(rows.value); }
            else { setContentError((rows.reason as Error).message); }
            if (events.status === "fulfilled") { setHistory([...events.value].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))); }
            else { setHistoryError((events.reason as Error).message); }
        } catch (exception) { if (active()) { setError((exception as Error).message); } }
        finally { if (active()) { setLoading(false); } }
    }, [client]);
    useFocusEffect(useCallback(() => {
        focused.current = true;
        if (codeRef.current) { void load(codeRef.current); }
        return () => { focused.current = false; generation.current++; setCamera(false); };
    }, [load]));
    const scanAction = (mode: "PALLET" | "PALLET_UNLOAD") => {
        if (!pallet || loading) { return; }
        const outcome = addScan(mode, pallet.trackingNumber, "MANUAL");
        if (outcome === "invalid") { setError("Nieprawidłowy numer palety"); return; }
        if (outcome === "queued") { router.push({pathname: "/history", params: {code: pallet.trackingNumber, queued: "1"}}); return; }
        router.push({pathname: "/scanner", params: {mode}});
    };
    const visible = useMemo(() => {
        const term = query.trim().toUpperCase().replace(/\s+/g, "");
        return contents.filter((item) => !term || item.shipmentId.includes(term) || item.trackingNumber?.toUpperCase().replace(/\s+/g, "").includes(term));
    }, [contents, query]);
    const failed = contents.filter((item) => item.error).length;
    return <FlatList data={visible} keyExtractor={(item) => item.shipmentId} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
        contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}
        ListHeaderComponent={<View style={styles.contentGroup}>
            <Card>
                <Field label="Numer palety" icon="pallet" value={code} onChangeText={setCode} onSubmitEditing={() => { Keyboard.dismiss(); void load(code); }}/>
                <Button label="Sprawdź paletę" icon="search" loading={loading} disabled={!code.trim()} onPress={() => { Keyboard.dismiss(); void load(code); }}/>
                <Button label={camera ? "Zamknij aparat" : "Skanuj paletę aparatem"} icon="scan" variant="secondary" disabled={loading} onPress={() => setCamera((value) => !value)}/>
                {camera ? <BarcodeCamera onScan={(number) => { void load(number); }}/> : null}
            </Card>
            {error ? <Banner tone="danger" title="Nie odczytano palety" description={error}/> : null}
            {pallet ? <>
                <Card>
                    <Text selectable style={styles.title}>{pallet.trackingNumber}</Text>
                    <View style={styles.pills}><Pill label={PALLET_STATUS_LABELS[pallet.palletStatus] || pallet.palletStatus}/>
                        <Pill label={pallet.loadable ? "Można załadować" : "Załadunek zablokowany"} tone={pallet.loadable ? "success" : "warning"}/></View>
                    {!pallet.loadable && pallet.loadBlockReason ? <Text style={styles.warning}>Powód blokady: {pallet.loadBlockReason}</Text> : null}
                    <Info label="Plomba" value={pallet.sealNumber}/>
                    <Info label="Masa brutto" value={formatPalletWeight(pallet.grossWeight, pallet.grossWeightUnit)}/>
                    <Info label="Limit masy" value={formatPalletWeight(pallet.maxGrossWeight, pallet.maxGrossWeightUnit)}/>
                    <Info label="Oddział początkowy — ID" value={pallet.originDepartmentId == null ? null : String(pallet.originDepartmentId)}/>
                    <Info label="Oddział docelowy — ID" value={pallet.destinationDepartmentId == null ? null : String(pallet.destinationDepartmentId)}/>
                    <Info label="Przewoźnik" value={pallet.carrier?.carrierName}/>
                    <Info label="Kierowca" value={pallet.carrier?.driverName}/>
                    <Info label="Pojazd" value={pallet.carrier?.vehicleRegistrationNumber}/>
                    <Info label="Naczepa" value={pallet.carrier?.trailerRegistrationNumber}/>
                    <Info label="Utworzona" value={formatDateTime(pallet.created)}/>
                    <Info label="Ostatnia zmiana" value={formatDateTime(pallet.modified)}/>
                    {pallet.refrigerated ? <Pill label="Transport chłodniczy" tone="info"/> : null}
                    {pallet.carrier?.driverPhone ? <Button label={`Zadzwoń: ${pallet.carrier.driverPhone}`} icon="phone" variant="secondary"
                        onPress={() => { void Linking.openURL(`tel:${pallet.carrier!.driverPhone}`).catch(() => setError("Nie udało się otworzyć telefonu")); }}/> : null}
                    <Button label="Kontroluj zawartość" icon="check" variant="secondary" disabled={loading}
                            onPress={() => router.push({pathname: "/pallet-check", params: {code: pallet.trackingNumber}})}/>
                    {roleAllowsMode(user?.role, "PALLET") ? <Button label="Załaduj w skanerze" icon="truck" disabled={loading || !pallet.loadable} onPress={() => scanAction("PALLET")}/> : null}
                    {roleAllowsMode(user?.role, "PALLET_UNLOAD") ? <Button label="Rozładuj w skanerze" icon="pallet" variant="secondary" disabled={loading} onPress={() => scanAction("PALLET_UNLOAD")}/> : null}
                    <Text style={styles.hint}>Operację zatwierdzisz osobno w skanerze. Status i blokady sprawdzi system.</Text>
                </Card>
                <SectionLabel>{`Paczki na palecie (${palletShipmentIds(pallet).length})`}</SectionLabel>
                <Field label="Filtruj zawartość" placeholder="Numer paczki lub ID" value={query} onChangeText={setQuery}/>
                {loading ? <Text style={styles.hint}>Trwa odczytywanie zawartości i historii…</Text> : null}
                {failed ? <Banner tone="warning" title={`Nie odczytano numerów ${failed} paczek`} description="Pozostają na liście pod swoimi identyfikatorami. Ponów sprawdzenie palety."/> : null}
                {contentError ? <Banner tone="warning" title="Nie odczytano zawartości" description={contentError}/> : null}
            </> : null}
        </View>}
        renderItem={({item}) => <Card>
            <Text selectable style={styles.text}>{item.trackingNumber || `Przesyłka ID: ${item.shipmentId}`}</Text>
            {item.error ? <Text style={styles.warning}>{item.error}</Text> : null}
            {item.trackingNumber ? <Button label="Sprawdź paczkę" variant="secondary" onPress={() => router.push({pathname: "/shipment-lookup", params: {code: item.trackingNumber!}})}/> : null}
        </Card>}
        ListEmptyComponent={!loading && pallet && !contentError ? <Text style={styles.hint}>{query ? "Brak pasujących paczek." : "Paleta nie zawiera paczek."}</Text> : undefined}
        ListFooterComponent={pallet ? <View style={styles.contentGroup}>
            <SectionLabel>Historia palety</SectionLabel>
            {historyError ? <Banner tone="warning" title="Nie odczytano historii" description={historyError}/> : null}
            {history.slice(0, historyLimit).map((entry, index) => <Card key={`${entry.occurredAt}.${index}`}>
                <Text style={styles.text}>{PALLET_EVENT_LABELS[entry.eventType] || entry.eventType}</Text>
                <Text style={styles.hint}>{formatDateTime(entry.occurredAt)} · {PALLET_STATUS_LABELS[entry.palletStatus] || entry.palletStatus}</Text>
                {entry.username || entry.userId != null ? <Text style={styles.hint}>Operator: {entry.username || `ID ${entry.userId}`}</Text> : null}
                {entry.details ? <Text selectable style={styles.hint}>{entry.details}</Text> : null}
            </Card>)}
            {!loading && !historyError && !history.length ? <Text style={styles.hint}>Brak zapisanych zdarzeń.</Text> : null}
            {history.length > historyLimit ? <Button label={`Pokaż kolejne zdarzenia (${history.length - historyLimit})`} variant="secondary" onPress={() => setHistoryLimit((value) => value + 20)}/> : null}
        </View> : undefined}/>
}
function Info({label, value}: {label: string; value?: string | null}) {
    return value ? <View style={styles.info}><Text style={styles.hint}>{label}</Text><Text selectable style={styles.text}>{value}</Text></View> : null;
}
const styles = StyleSheet.create({
    content: {padding: spacing.lg, gap: spacing.md}, contentGroup: {gap: spacing.md},
    title: {color: colors.text, fontSize: 20, fontWeight: "700"}, text: {color: colors.text, fontSize: 14},
    hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19}, warning: {color: colors.warningText, fontSize: 13},
    info: {gap: spacing.xs}, pills: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
});
