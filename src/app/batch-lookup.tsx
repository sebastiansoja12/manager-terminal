import {router, useFocusEffect} from "expo-router";
import React, {useCallback, useMemo, useRef, useState} from "react";
import {Alert, FlatList, Keyboard, Platform, ScrollView, StyleSheet, Text, TextInput, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ManagerClient} from "../api/client";
import {readJson, writeJson} from "../state/storage";
import {useTerminal} from "../state/TerminalContext";
import {batchCodesToCheck, batchDepartmentCounts, batchLookupInterruption, batchLookupReport, batchLookupSummary, filterBatchParcels, lookupBatchParcels, pendingBatchParcel, planBatchCodePaste, readBatchCodes, readBatchLookupDraft} from "../terminal/batchLookup";
import type {BatchParcel} from "../terminal/batchLookup";
import {formatDateTime, SHIPMENT_STATUS_LABELS} from "../terminal/shipmentLookup";
import type {ShipmentStatus} from "../terminal/shipmentLookup";
import {BarcodeCamera} from "../ui/BarcodeCamera";
import {ReportButton} from "../ui/ReportButton";
import {Banner, Button, Card, Chip, Field, IconButton, Pill, SectionLabel} from "../ui/components";
import {colors, spacing} from "../ui/theme";

export default function BatchLookupScreen() {
    const {client, user, serverUrl} = useTerminal();
    const key = `terminal.batch-lookup.${JSON.stringify([serverUrl, user?.userId.value, new Date().toLocaleDateString("sv-SE")])}`;
    return client && user ? <BatchWorkspace key={key} client={client} storageKey={key}/>
        : <Banner tone="warning" title="Zaloguj się, aby sprawdzić paczki"/>;
}
function BatchWorkspace({client, storageKey}: {client: ManagerClient; storageKey: string}) {
    const insets = useSafeAreaInsets();
    const [rows, setRows] = useState<BatchParcel[]>([]);
    const rowsRef = useRef<BatchParcel[]>([]);
    const [ready, setReady] = useState(false);
    const [checking, setChecking] = useState(false);
    const [paused, setPaused] = useState(false);
    const pausedRef = useRef(false);
    const [interruption, setInterruption] = useState<string | null>(null);
    const [saveError, setSaveError] = useState(false);
    const [readError, setReadError] = useState<string | null>(null);
    const [code, setCode] = useState("");
    const [camera, setCamera] = useState(false);
    const [feedback, setFeedback] = useState<string | null>(null);
    const [filter, setFilter] = useState("ALL");
    const [query, setQuery] = useState("");
    const [department, setDepartment] = useState<string | null | undefined>(undefined);
    const [softKeyboard, setSoftKeyboard] = useState(true);
    const [pasteOpen, setPasteOpen] = useState(false);
    const [paste, setPaste] = useState("");
    const [pasteError, setPasteError] = useState<string | null>(null);
    const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
    const restored = useRef(false);
    const focused = useRef(false);
    const generation = useRef(0);
    const waiting = useRef<string[]>([]);
    const running = useRef(false);
    const writes = useRef(Promise.resolve());
    const writeVersion = useRef(0);
    const commit = useCallback((next: BatchParcel[]) => { rowsRef.current = next; setRows(next); }, []);
    const persist = useCallback(() => {
        const codes = rowsRef.current.map((row) => row.code);
        const version = ++writeVersion.current;
        const snapshot = {codes, paused: pausedRef.current};
        writes.current = writes.current.then(() => writeJson(storageKey, snapshot, true))
            .then(() => { if (version === writeVersion.current) { setSaveError(false); } })
            .catch(() => { if (version === writeVersion.current) { setSaveError(true); } });
    }, [storageKey]);
    const work = useCallback(async () => {
        if (running.current || !focused.current || pausedRef.current) { return; }
        running.current = true; setChecking(true);
        const current = generation.current;
        const active = () => focused.current && current === generation.current;
        try {
            while (waiting.current.length && active() && !pausedRef.current) {
                const codes = waiting.current.splice(0, 3);
                const checked = await lookupBatchParcels(client, codes);
                if (!active()) { return; }
                const results = new Map(checked.map((row) => [row.code, row]));
                commit(rowsRef.current.map((row) => results.get(row.code) || row));
                const stopped = batchLookupInterruption(checked);
                if (stopped) {
                    waiting.current = [];
                    commit(rowsRef.current.map((row) => row.state === "CHECKING" ? {...row, state: "ERROR", error: stopped} : row));
                    setInterruption(pausedRef.current ? null : stopped); setCamera(false); break;
                }
            }
        } finally { if (active()) { running.current = false; setChecking(false); } }
    }, [client, commit]);
    const restore = useCallback(async () => {
        if (running.current) { return; }
        const current = ++generation.current;
        setReady(false); setReadError(null);
        try {
            const saved = restored.current ? {codes: rowsRef.current.map((row) => row.code), paused: pausedRef.current} : readBatchLookupDraft(await readJson<unknown>(storageKey, [], true));
            if (!focused.current || generation.current !== current) { return; }
            restored.current = true; setReady(true); setInterruption(null);
            pausedRef.current = saved.paused; setPaused(saved.paused);
            commit(saved.codes.map(pendingBatchParcel)); waiting.current = [...saved.codes];
            void work();
        } catch (exception) {
            if (focused.current && generation.current === current) {
                setReadError(`Nie odczytano zapisanej kontroli. Nie nadpisano skanów. ${(exception as Error).message}`);
            }
        }
    }, [storageKey, commit, work]);
    useFocusEffect(useCallback(() => {
        focused.current = true;
        void restore();
        return () => { focused.current = false; generation.current++; waiting.current = []; running.current = false; setCamera(false); setChecking(false); };
    }, [restore]));
    const add = (value: string) => {
        if (!ready || interruption) { return; }
        const number = readBatchCodes([value])[0];
        if (!number) { return; }
        if (rowsRef.current.some((row) => row.code === number)) { setFeedback(`Już na liście: ${number}`); return; }
        commit([pendingBatchParcel(number), ...rowsRef.current]); waiting.current.push(number); persist();
        setFeedback(`Dodano do sprawdzenia: ${number}`); void work();
    };
    const submit = () => {
        add(code); setCode(""); setSoftKeyboard(false); Keyboard.dismiss();
        if (Platform.OS !== "ios") { inputRef.current?.focus(); }
    };
    const addPaste = () => {
        if (!ready || interruption) { return; }
        try {
            const plan = planBatchCodePaste(rowsRef.current.map((row) => row.code), paste);
            if (!plan.addedCodes.length && !plan.duplicates) { setPasteError("Wklej numery, po jednym w każdym wierszu."); return; }
            commit([...plan.addedCodes.map(pendingBatchParcel), ...rowsRef.current]); waiting.current.push(...plan.addedCodes);
            persist(); setPaste(""); setPasteError(null); setPasteOpen(false); Keyboard.dismiss();
            setFeedback(`Dodano: ${plan.addedCodes.length}. Pominięto duplikaty: ${plan.duplicates}.`); void work();
        } catch (exception) { setPasteError((exception as Error).message); }
    };
    const refresh = (errorsOnly = false) => {
        if (running.current || !ready) { return; }
        pausedRef.current = false; setPaused(false);
        setInterruption(null);
        const codes = batchCodesToCheck(rowsRef.current, errorsOnly ? "RETRY" : "ALL");
        const selected = new Set(codes);
        commit(rowsRef.current.map((row) => selected.has(row.code) ? pendingBatchParcel(row.code) : row));
        waiting.current = codes; persist(); void work();
    };
    const togglePause = () => {
        if (!ready) { return; }
        const next = !pausedRef.current;
        pausedRef.current = next; setPaused(next);
        if (next) { setInterruption(null); }
        persist();
        if (!next) {
            if (!running.current) {
                const codes = batchCodesToCheck(rowsRef.current, "RESUME");
                const selected = new Set(codes);
                commit(rowsRef.current.map((row) => selected.has(row.code) ? pendingBatchParcel(row.code) : row));
                waiting.current = codes;
            }
            void work();
        }
    };
    const resetFilters = () => { setFilter("ALL"); setQuery(""); setDepartment(undefined); };
    const clear = () => {
        const reset = () => {
            if (running.current) { setFeedback("Trwa odczyt statusów. Zaczekaj na jego zakończenie."); return; }
            if (!ready) { pausedRef.current = true; setPaused(true); }
            restored.current = true; setReady(true); setReadError(null);
            commit([]); waiting.current = []; setInterruption(null); setFeedback(null); resetFilters(); persist();
        };
        const message = readError ? "Nie odczytano poprzedniej kontroli. Zastąpimy ją pustą listą z wstrzymanym odczytem. Dotychczasowe skany tej kontroli zostaną usunięte."
            : `Usuniemy całą listę (${rowsRef.current.length} kodów), również pozycje ukryte przez filtry. Dane w systemie pozostaną bez zmian.`;
        if (Platform.OS === "web") { if (window.confirm(message)) { reset(); } }
        else { Alert.alert("Usunąć listę?", message, [{text: "Anuluj", style: "cancel"}, {text: "Usuń", style: "destructive", onPress: reset}]); }
    };
    const summary = batchLookupSummary(rows);
    const visible = useMemo(() => filterBatchParcels(rows, {query, status: filter, department}), [rows, query, filter, department]);
    const departments = useMemo(() => batchDepartmentCounts(rows), [rows]);
    return <FlatList data={visible} keyExtractor={(row) => row.code} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
        contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}
        ListHeaderComponent={<View style={styles.group}>
            {readError ? <>
                <Banner tone="danger" title="Nie można rozpocząć kontroli" description={readError}
                    action={{label: "Ponów odczyt", onPress: () => { void restore(); }}}/>
                <Button label="Rozpocznij pustą kontrolę" variant="ghost" onPress={clear}/>
            </> : null}
            <Card>
                <SectionLabel>Kontrola statusów paczek</SectionLabel>
                <Text style={styles.hint}>Skanuj kolejne paczki, aby odczytać ich statusy i ostatnie zdarzenie. Kontrola nie zmienia danych w systemie.</Text>
                <Field label="Numer paczki" inputRef={inputRef} value={code} onChangeText={setCode} onSubmitEditing={submit} blurOnSubmit={false}
                    showSoftInputOnFocus={softKeyboard} editable={ready && !interruption}/>
                <Button label="Dodaj do kontroli" icon="scan" disabled={!ready || Boolean(interruption) || !code.trim()} onPress={submit}/>
                <Button label="Pokaż klawiaturę" variant="ghost" onPress={() => { setSoftKeyboard(true); inputRef.current?.blur(); setTimeout(() => inputRef.current?.focus(), 50); }}/>
                <Button label={camera ? "Zamknij aparat" : "Skanuj aparatem"} icon="camera" variant="secondary" disabled={!ready || Boolean(interruption)} onPress={() => setCamera((value) => !value)}/>
                {camera ? <BarcodeCamera onScan={add}/> : null}
                <Button label={pasteOpen ? "Zamknij wklejanie listy" : "Wklej listę numerów"} icon="list" variant="secondary" onPress={() => setPasteOpen((value) => !value)}/>
                {pasteOpen ? <>
                    <Field label="Jeden numer w każdym wierszu" multiline maxLength={50000} value={paste} onChangeText={setPaste} style={{minHeight: 120, textAlignVertical: "top"}}/>
                    <Text style={styles.hint}>Do 500 różnych numerów naraz. Istniejące numery i duplikaty zostaną pominięte.</Text>
                    {pasteError ? <Banner tone="warning" title="Nie dodano listy" description={pasteError}/> : null}
                    <Button label="Dodaj wklejone numery" disabled={!ready || Boolean(interruption) || !paste.trim()} onPress={addPaste}/>
                </> : null}
                {feedback ? <Text accessibilityLiveRegion="polite" style={styles.hint}>{feedback}</Text> : null}
                <View style={styles.pills}><Pill label={`Odczytane: ${summary.found}`}/><Pill label={`Nie znaleziono: ${summary.notFound}`} tone={summary.notFound ? "warning" : "neutral"}/>
                    <Pill label={`Błędy: ${summary.errors}`} tone={summary.errors ? "warning" : "neutral"}/><Pill label={`Oczekują: ${summary.checking}`}/></View>
            </Card>
            {interruption ? <Banner tone="warning" title="Kontrola wymaga ponowienia" description={interruption}/> : null}
            <Button label={paused ? "Wznów odczyt statusów" : "Wstrzymaj odczyt i zbieraj kody"} icon={paused ? "refresh" : "list"} variant="secondary" disabled={!ready} onPress={togglePause}/>
            {paused ? <Banner tone="info" title="Odczyt wstrzymany" description={checking ? "Bieżące żądania dokończą się. Kolejne numery będą czekać do wznowienia." : "Możesz dalej zbierać numery. Sprawdzenie rozpocznie się po wznowieniu odczytu; wybór jest zachowywany po restarcie."}/> : null}
            {saveError ? <Banner tone="warning" title="Nie zapisano listy na telefonie" description="Skany pozostają na ekranie. Ponów zapis przed wyjściem."
                action={{label: "Ponów zapis", onPress: persist}}/> : null}
            <Button label="Odśwież wszystkie statusy" icon="refresh" variant="secondary" loading={checking} disabled={!ready || !rows.length} onPress={() => refresh()}/>
            {summary.errors || summary.notFound ? <Button label="Ponów błędy i nieznane" variant="secondary" disabled={checking} onPress={() => refresh(true)}/> : null}
            <Field label="Szukaj na liście kontroli" icon="search" placeholder="Numer paczki, oddział lub komunikat" value={query} onChangeText={setQuery}/>
            <View style={styles.pills}>
                <Chip label={`Wszystkie (${rows.length})`} selected={filter === "ALL"} onPress={() => setFilter("ALL")}/>
                <Chip label="Błędy i nieznane" selected={filter === "ERRORS"} onPress={() => setFilter("ERRORS")}/>
                {Object.entries(summary.statuses).map(([status, count]) => <Chip key={status} label={`${SHIPMENT_STATUS_LABELS[status as ShipmentStatus] || status} (${count})`} selected={filter === status} onPress={() => setFilter(status)}/>)}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pills}>
                <Chip label="Wszystkie oddziały" selected={department === undefined} onPress={() => setDepartment(undefined)}/>
                {departments.map((entry) => <Chip key={JSON.stringify(entry.code)} label={`${entry.code === null ? "Brak informacji o oddziale" : `Oddział ${entry.code}`} (${entry.count})`}
                    selected={department === entry.code} onPress={() => setDepartment(entry.code)}/>)}
            </ScrollView>
            {query.trim() || filter !== "ALL" || department !== undefined ? <Button label="Wyczyść filtry listy" variant="ghost" onPress={resetFilters}/> : null}
            <Text style={styles.hint}>Wybrane pozycje: {visible.length}/{rows.length}. Filtr oddziału dotyczy ostatniego odczytanego zdarzenia; nie potwierdza miejsca składowania.</Text>
            <ReportButton title="Kontrola statusów paczek" filename="manager-statusy-paczek.txt" message={batchLookupReport(visible, {totalCount: rows.length})} disabled={checking || !ready || !visible.length}/>
            <Text style={styles.hint}>Raport obejmuje tylko pozycje pasujące do filtrów. Odświeżanie statusów i usuwanie listy dotyczą całej kontroli.</Text>
            <Text style={styles.hint}>Kody są zapisywane na dziś dla bieżącego operatora. Po otwarciu ekranu statusy są odczytywane ponownie. Ostatni oddział w zdarzeniach nie potwierdza fizycznej obecności paczki.</Text>
        </View>}
        renderItem={({item}) => <Card>
            <View style={styles.row}><Text selectable style={styles.code}>{item.code}</Text>
                <IconButton icon="trash" label={`Usuń ${item.code}`} disabled={checking} onPress={() => { commit(rowsRef.current.filter((row) => row.code !== item.code)); persist(); }}/></View>
            {item.state === "FOUND" ? <>
                <Pill label={SHIPMENT_STATUS_LABELS[item.shipmentStatus as ShipmentStatus] || item.shipmentStatus || "Brak statusu"}/>
                <Text style={styles.hint}>Sprawdzono: {formatDateTime(item.checkedAt)}</Text>
                {item.lastEventAt ? <Text style={styles.hint}>Ostatnie zdarzenie: {formatDateTime(item.lastEventAt)}{item.departmentCode ? ` · Oddział ${item.departmentCode}` : ""}</Text> : null}
                <Button label="Sprawdź szczegóły paczki" variant="secondary" onPress={() => router.push({pathname: "/shipment-lookup", params: {code: item.code}})}/>
                <Button label="Zgłoś problem z paczką" icon="alert" variant="secondary"
                    onPress={() => router.push({pathname: "/shipment-incidents", params: {code: item.code, category: item.shipmentStatus === "LOST" ? "MISSING" : "DAMAGED"}})}/>
            </> : <Banner tone={item.state === "CHECKING" ? "info" : "warning"} title={item.state === "CHECKING" ? "Oczekuje na odczyt" : item.state === "NOT_FOUND" ? "Nie znaleziono paczki" : "Nie sprawdzono statusu"} description={item.error}/>}
        </Card>}
        ListEmptyComponent={<Text style={styles.hint}>{rows.length ? "Brak paczek pasujących do filtra." : ready ? "Zeskanuj pierwszą paczkę." : "Odczytywanie zapisanej listy…"}</Text>}
        ListFooterComponent={rows.length ? <Button label="Usuń listę kontroli" icon="trash" variant="ghost" disabled={checking} onPress={clear}/> : undefined}/>;
}
const styles = StyleSheet.create({
    content: {padding: spacing.lg, gap: spacing.md}, group: {gap: spacing.md},
    hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19}, code: {color: colors.text, fontSize: 16, fontWeight: "700", flex: 1},
    row: {flexDirection: "row", alignItems: "center", gap: spacing.sm}, pills: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
});
