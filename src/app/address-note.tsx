import {router, useFocusEffect, useLocalSearchParams, usePreventRemove} from "expo-router";
import React, {useCallback, useMemo, useRef, useState} from "react";
import {ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {useTerminal} from "../state/TerminalContext";
import {readJson, writeJson} from "../state/storage";
import {addressNoteKey, persistAddressNote, MAX_ADDRESS_NOTE, noteAddressFromParam, readAddressNote} from "../terminal/addressNotes";
import type {AddressNote} from "../terminal/addressNotes";
import type {RouteAddress} from "../terminal/route";
import {routeAddress} from "../terminal/route";
import {formatDateTime} from "../terminal/shipmentLookup";
import {Banner, Button, Card, Field, Pill} from "../ui/components";
import {colors, spacing} from "../ui/theme";

export default function AddressNoteScreen() {
    const {address: rawAddress} = useLocalSearchParams<{address?: string}>();
    const {serverUrl, user} = useTerminal();
    const address = useMemo(() => noteAddressFromParam(rawAddress), [rawAddress]);
    if (!user || !address) { return <Banner tone="warning" title="Wybierz potwierdzony adres z trasy lub dostawy"/>; }
    const noteKey = addressNoteKey(serverUrl, user.userId.value, address);
    return <NoteEditor key={noteKey} address={address} noteKey={noteKey}/>;
}
function NoteEditor({address, noteKey}: {address: RouteAddress; noteKey: string}) {
    const insets = useSafeAreaInsets();
    const [saved, setSaved] = useState<AddressNote | null>(null);
    const savedRef = useRef<AddressNote | null>(null);
    const [text, setText] = useState("");
    const textRef = useRef("");
    const [ready, setReady] = useState(false);
    const [loading, setLoading] = useState(false);
    const loadingRef = useRef(false);
    const [saving, setSaving] = useState(false);
    const savingRef = useRef(false);
    const [readError, setReadError] = useState<string | null>(null);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [success, setSuccess] = useState(false);
    const [allowLeave, setAllowLeave] = useState(false);
    const focused = useRef(false);
    const generation = useRef(0);
    const dirty = text !== (saved?.text || "");
    const load = useCallback(async (discardChanges = false) => {
        if (savingRef.current) { return; }
        if (!discardChanges && textRef.current !== (savedRef.current?.text || "")) { return; }
        const current = ++generation.current;
        loadingRef.current = true; setLoading(true); setReadError(null); setSuccess(false);
        try {
            const record = readAddressNote(await readJson<unknown>(noteKey, null, true), address);
            if (focused.current && current === generation.current) {
                savedRef.current = record; setSaved(record); textRef.current = record?.text || ""; setText(textRef.current);
                setReady(true); setSaveError(null);
            }
        } catch (exception) {
            if (focused.current && current === generation.current) { setReadError((exception as Error).message); setReady(false); }
        } finally { if (current === generation.current) { loadingRef.current = false; if (focused.current) { setLoading(false); } } }
    }, [noteKey, address]);
    useFocusEffect(useCallback(() => {
        focused.current = true; void load();
        return () => { focused.current = false; generation.current++; loadingRef.current = false; };
    }, [load]));
    usePreventRemove(!allowLeave && (dirty || saving), ({repeat}) => {
        if (savingRef.current) {
            if (Platform.OS === "web") { window.alert("Trwa zapis wskazówek. Zaczekaj na wynik."); }
            else { Alert.alert("Zapis w toku", "Zaczekaj na wynik zapisu wskazówek."); }
            return;
        }
        const leave = () => { setAllowLeave(true); repeat(); };
        const message = "Masz niezapisane wskazówki. Wyjść bez zapisu zmian?";
        if (Platform.OS === "web") { if (window.confirm(message)) { leave(); } }
        else { Alert.alert("Niezapisane zmiany", message, [{text: "Zostań", style: "cancel"}, {text: "Wyjdź bez zapisu", style: "destructive", onPress: leave}]); }
    });
    const save = async (remove = false, discardUnreadable = false) => {
        if (savingRef.current || loadingRef.current || (!ready && !discardUnreadable)) { return; }
        const sourceText = textRef.current;
        const baseline = savedRef.current;
        savingRef.current = true; setSaving(true); setSuccess(false); setSaveError(null);
        try {
            const next = discardUnreadable ? null : await persistAddressNote(address, remove ? "" : sourceText, baseline, {
                read: () => readJson<unknown>(noteKey, null, true), write: (record) => writeJson(noteKey, record, true),
            });
            if (discardUnreadable) { await writeJson(noteKey, null, true); }
            savedRef.current = next; setSaved(next); textRef.current = next?.text || ""; setText(textRef.current);
            setReady(true); setReadError(null); setSuccess(true);
        } catch (exception) { setSaveError((exception as Error).message); }
        finally { savingRef.current = false; setSaving(false); }
    };
    const confirmRemoval = () => {
        const message = "Usuniemy wskazówki tylko dla tego adresu, operatora i serwera na tym terminalu.";
        const remove = () => { void save(true, Boolean(readError)); };
        if (Platform.OS === "web") { if (window.confirm(`Usunąć wskazówki?\n\n${message}`)) { remove(); } }
        else { Alert.alert("Usunąć wskazówki?", message, [{text: "Anuluj", style: "cancel"}, {text: "Usuń", style: "destructive", onPress: remove}]); }
    };
    const reload = () => {
        if (!dirty) { void load(true); return; }
        const action = () => { void load(true); };
        const message = "Zastąpić niezapisany tekst wersją z pamięci urządzenia?";
        if (Platform.OS === "web") { if (window.confirm(message)) { action(); } }
        else { Alert.alert("Odczytać zapis ponownie?", message, [{text: "Anuluj", style: "cancel"}, {text: "Odczytaj", onPress: action}]); }
    };
    return <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}>
        <Card><Pill label="Wskazówki do adresu"/><Text selectable style={styles.address}>{routeAddress(address)}</Text><Text style={styles.hint}>Tylko na tym terminalu, dla Twojego konta i tego serwera. Dostępne także przy kolejnych dostawach pod ten sam adres.</Text></Card>
        {loading ? <ActivityIndicator color={colors.primary}/> : null}
        {readError ? <Banner tone="danger" title="Nie odczytano wskazówek" description={readError} action={{label: "Ponów odczyt", onPress: reload}}/> : null}
        <Field label="Wskazówki dojazdu i wejścia" multiline value={text} editable={ready && !loading && !saving} maxLength={MAX_ADDRESS_NOTE}
            onChangeText={(value) => { if (savingRef.current || loadingRef.current) { return; } textRef.current = value; setText(value); setSuccess(false); }}
            placeholder="Np. wejście od podwórka, rampa po lewej stronie, odbiór w recepcji…" style={styles.input}/>
        <View style={styles.row}><Text style={styles.hint}>{text.length}/{MAX_ADDRESS_NOTE}</Text>{dirty ? <Pill tone="warning" label="Niezapisane zmiany"/> : saved ? <Pill tone="success" label="Zapisane na urządzeniu"/> : null}</View>
        {saved ? <Text style={styles.hint}>Zapis: {formatDateTime(saved.updatedAt)}</Text> : null}
        {saveError ? <Banner tone="danger" title="Nie zapisano wskazówek" description={saveError}/> : null}
        {success ? <Banner tone="success" title={saved ? "Wskazówki zapisane" : "Wskazówki usunięte"}/> : null}
        <Button label="Zapisz wskazówki" icon="check" loading={saving} disabled={!ready || loading || !dirty || !text.trim()} onPress={() => { void save(); }}/>
        <Button label="Odczytaj zapis ponownie" icon="refresh" variant="secondary" disabled={saving || loading} onPress={reload}/>
        {saved || readError ? <Button label={readError ? "Usuń zapis dla tego adresu" : "Usuń wskazówki"} icon="trash" variant="ghost" disabled={saving || loading} onPress={confirmRemoval}/> : null}
        <Button label="Wszystkie moje wskazówki" icon="list" variant="ghost" disabled={saving} onPress={() => router.push("/address-notes")}/>
    </ScrollView>;
}
const styles = StyleSheet.create({content: {padding: spacing.lg, gap: spacing.lg, width: "100%", maxWidth: 760, alignSelf: "center"}, address: {color: colors.text, fontSize: 20, fontWeight: "600", lineHeight: 27}, hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19}, input: {minHeight: 150, paddingVertical: spacing.md, textAlignVertical: "top"}, row: {flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm}});
