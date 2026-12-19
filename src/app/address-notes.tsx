import {router, useFocusEffect} from "expo-router";
import React, {useCallback, useMemo, useRef, useState} from "react";
import {ActivityIndicator, FlatList, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {useTerminal} from "../state/TerminalContext";
import {readJsonEntries} from "../state/storage";
import {addressNoteKey, addressNotePrefix, filterAddressNotes, listAddressNotes} from "../terminal/addressNotes";
import type {AddressNote} from "../terminal/addressNotes";
import {routeAddress} from "../terminal/route";
import {formatDateTime} from "../terminal/shipmentLookup";
import {Banner, Button, Card, Field, Pill} from "../ui/components";
import {colors, spacing} from "../ui/theme";

export default function AddressNotesScreen() {
    const {serverUrl, user} = useTerminal();
    return user ? <NotesWorkspace key={JSON.stringify([serverUrl, user.userId.value])} serverUrl={serverUrl} userId={user.userId.value}/>
        : <Banner tone="warning" title="Zaloguj się, aby wyświetlić swoje wskazówki"/>;
}
function NotesWorkspace({serverUrl, userId}: {serverUrl: string; userId: string | number}) {
    const insets = useSafeAreaInsets();
    const [notes, setNotes] = useState<AddressNote[]>([]);
    const [query, setQuery] = useState("");
    const [invalid, setInvalid] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const generation = useRef(0);
    const focused = useRef(false);
    const load = useCallback(async () => {
        const current = ++generation.current;
        setLoading(true); setError(null);
        try {
            const result = listAddressNotes(await readJsonEntries(addressNotePrefix(serverUrl, userId)), serverUrl, userId);
            if (focused.current && current === generation.current) { setNotes(result.notes); setInvalid(result.invalidCount); }
        } catch (exception) { if (focused.current && current === generation.current) { setNotes([]); setInvalid(0); setError((exception as Error).message); } }
        finally { if (focused.current && current === generation.current) { setLoading(false); } }
    }, [serverUrl, userId]);
    useFocusEffect(useCallback(() => {
        focused.current = true; void load();
        return () => { focused.current = false; generation.current++; };
    }, [load]));
    const visible = useMemo(() => filterAddressNotes(notes, query), [notes, query]);
    return <FlatList data={visible} keyExtractor={(note) => addressNoteKey(serverUrl, userId, note.address)} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
        contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}
        ListHeaderComponent={<View style={styles.group}>
            <Text style={styles.hint}>Prywatne wskazówki zapisane na tym urządzeniu dla Twojego konta i serwera. Dodaj adres z trasy lub karty dostawy. Lista działa bez sieci.</Text>
            <Field label="Znajdź wskazówki" icon="search" placeholder="Ulica, miejscowość lub treść wskazówek" value={query} onChangeText={setQuery}/>
            <Text style={styles.hint}>Adresy: {visible.length}/{notes.length}</Text>
            {loading ? <ActivityIndicator color={colors.primary}/> : null}
            {error ? <Banner tone="danger" title="Nie odczytano wskazówek" description={error} action={{label: "Ponów", onPress: () => { void load(); }}}/> : null}
            {invalid ? <Banner tone="warning" title={`Nieczytelne zapisy: ${invalid}`} description="Nie zostały nadpisane ani usunięte. Otwórz właściwy adres z dostawy, aby ponowić odczyt lub usunąć jego zapis."/> : null}
        </View>}
        renderItem={({item}) => <Card><Pill label="Wskazówki do adresu"/><Text style={styles.address}>{routeAddress(item.address)}</Text><Text numberOfLines={4} style={styles.text}>{item.text}</Text>
            <Text style={styles.hint}>Zapis: {formatDateTime(item.updatedAt)}</Text><Button label="Otwórz wskazówki" variant="secondary" onPress={() => router.push({pathname: "/address-note", params: {address: JSON.stringify(item.address)}})}/></Card>}
        ListEmptyComponent={!loading && !error ? <Text style={styles.hint}>{query ? "Brak wskazówek pasujących do wyszukiwania." : "Nie masz jeszcze zapisanych wskazówek. Dodaj je przy adresie dostawy."}</Text> : undefined}/>;
}
const styles = StyleSheet.create({content: {padding: spacing.lg, gap: spacing.lg, width: "100%", maxWidth: 760, alignSelf: "center"}, group: {gap: spacing.md}, address: {color: colors.text, fontSize: 18, fontWeight: "600", lineHeight: 25}, text: {color: colors.textSecondary, fontSize: 14, lineHeight: 21}, hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19}});
