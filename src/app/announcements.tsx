import {useFocusEffect} from "expo-router";
import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {ActivityIndicator, Alert, AppState, FlatList, Platform, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ManagerClient} from "../api/client";
import {useTerminal} from "../state/TerminalContext";
import {readJson, writeJson} from "../state/storage";
import {ANNOUNCEMENT_SEVERITIES, announcementIsRead, announcementReadsKey, announcementTime, filterAnnouncements, readAnnouncementReads, toggleAnnouncementRead} from "../terminal/announcements";
import type {Announcement, AnnouncementReads, MaintenanceStatus} from "../terminal/announcements";
import {Banner, Button, Card, Disclosure, Field, Pill, SectionLabel, SegmentedControl} from "../ui/components";
import {colors, spacing} from "../ui/theme";

const dateLabel = (value: string) => new Date(announcementTime(value)!).toLocaleString("pl-PL");
export default function AnnouncementsScreen() {
    const {client, user, serverUrl} = useTerminal();
    return client && user ? <CommunicationsWorkspace key={JSON.stringify([serverUrl, user.userId.value])} client={client} readsKey={announcementReadsKey(serverUrl, user.userId.value)}/>
        : <Banner tone="warning" title="Zaloguj się, aby odczytać komunikaty"/>;
}
function CommunicationsWorkspace({client, readsKey}: {client: ManagerClient; readsKey: string}) {
    const insets = useSafeAreaInsets();
    const [notices, setNotices] = useState<Announcement[] | null>(null);
    const [maintenance, setMaintenance] = useState<MaintenanceStatus | null>(null);
    const [reads, setReads] = useState<AnnouncementReads | null>(null);
    const readsRef = useRef<AnnouncementReads | null>(null);
    const [loading, setLoading] = useState(true);
    const [checkedAt, setCheckedAt] = useState<string | null>(null);
    const [noticeError, setNoticeError] = useState<string | null>(null);
    const [maintenanceError, setMaintenanceError] = useState<string | null>(null);
    const [readError, setReadError] = useState<string | null>(null);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [saving, setSaving] = useState<string | null>(null);
    const savingRef = useRef(false);
    const writes = useRef(Promise.resolve());
    const [query, setQuery] = useState("");
    const [view, setView] = useState<"ALL" | "UNREAD">("ALL");
    const focused = useRef(false);
    const generation = useRef(0);
    const load = useCallback(async () => {
        const current = ++generation.current;
        setLoading(true); setNotices(null); setMaintenance(null); setCheckedAt(null);
        setNoticeError(null); setMaintenanceError(null); setReadError(null); setReads(null); readsRef.current = null;
        await writes.current;
        if (!focused.current || current !== generation.current) { return; }
        const [announcements, system, local] = await Promise.allSettled([
            client.currentAnnouncements(), client.maintenanceStatus(), readJson<unknown>(readsKey, {}, true).then(readAnnouncementReads),
        ]);
        if (!focused.current || current !== generation.current) { return; }
        if (announcements.status === "fulfilled") { setNotices(announcements.value); }
        else { setNoticeError((announcements.reason as Error).message); }
        if (system.status === "fulfilled") { setMaintenance(system.value); }
        else { setMaintenanceError((system.reason as Error).message); }
        if (local.status === "fulfilled") { readsRef.current = local.value; setReads(local.value); }
        else { setReadError((local.reason as Error).message); setView("ALL"); }
        setCheckedAt(new Date().toISOString()); setLoading(false);
    }, [client, readsKey]);
    useFocusEffect(useCallback(() => {
        focused.current = true; void load();
        return () => { focused.current = false; generation.current++; };
    }, [load]));
    useEffect(() => {
        const listener = AppState.addEventListener("change", (state) => { if (state === "active" && focused.current) { void load(); } });
        return () => listener.remove();
    }, [load]);
    const storeReads = (next: AnnouncementReads, id: string) => {
        if (savingRef.current || loading) { return; }
        savingRef.current = true; setSaving(id); setSaveError(null);
        writes.current = writes.current.then(() => writeJson(readsKey, next, true))
            .then(() => { readsRef.current = next; setReads(next); setReadError(null); })
            .catch((exception: Error) => setSaveError(exception.message))
            .finally(() => { savingRef.current = false; setSaving(null); });
    };
    const markRead = (notice: Announcement) => {
        if (savingRef.current || loading || !notices || readsRef.current === null) { return; }
        storeReads(toggleAnnouncementRead(notices, readsRef.current, notice), notice.id);
    };
    const resetReads = () => {
        const clear = () => storeReads({}, "reset");
        const message = "Usuniemy tylko lokalne oznaczenia przeczytania dla Twojego konta i tego serwera na terminalu.";
        if (Platform.OS === "web") { if (window.confirm(`Wyczyścić oznaczenia?\n\n${message}`)) { clear(); } }
        else { Alert.alert("Wyczyścić oznaczenia?", message, [{text: "Anuluj", style: "cancel"}, {text: "Wyczyść", style: "destructive", onPress: clear}]); }
    };
    const visible = useMemo(() => filterAnnouncements(notices || [], reads, query, view === "UNREAD"), [notices, reads, query, view]);
    const unreadCount = notices !== null && reads !== null ? notices.filter((notice) => !announcementIsRead(notice, reads)).length : null;
    return <FlatList data={visible} keyExtractor={(notice) => notice.id} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
        contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}
        ListHeaderComponent={<View style={styles.group}>
            <SectionLabel>Stan prac serwisowych</SectionLabel>
            {maintenance ? <Banner tone={maintenance.enabled ? "warning" : "info"}
                title={maintenance.enabled ? "Włączone prace serwisowe" : "Brak włączonych prac serwisowych"}
                description={maintenance.enabled ? maintenance.message || "Operator zgłosił prace serwisowe." : "To stan trybu serwisowego, nie test wszystkich usług systemu."}/> : null}
            {maintenanceError ? <Banner tone="warning" title="Nie odczytano stanu serwisowego" description={maintenanceError}/> : null}
            <Button label="Odśwież komunikaty i stan" icon="refresh" variant="secondary" loading={loading} onPress={() => { void load(); }}/>
            <Field label="Znajdź komunikat" icon="search" placeholder="Tytuł, treść lub priorytet" value={query} onChangeText={setQuery}/>
            <SegmentedControl value={view} onChange={setView} options={[{value: "ALL", label: "Wszystkie"}, {value: "UNREAD", label: unreadCount === null ? "Nieprzeczytane (?)" : `Nieprzeczytane (${unreadCount})`}]}/>
            <Disclosure title="Odczyt i oznaczenia">
                {checkedAt ? <Text style={styles.hint}>Odczyt: {new Date(checkedAt).toLocaleString("pl-PL")}</Text> : null}
                <Text style={styles.hint}>Komunikaty dla Twojego konta są pobierane z sieci. Oznaczenie przeczytanej wersji jest zapisane tylko na tym terminalu.</Text>
                {readError || (reads && Object.keys(reads).length) ? <Button label="Wyczyść lokalne oznaczenia przeczytania" icon="trash" variant="ghost" disabled={loading || saving !== null} onPress={resetReads}/> : null}
            </Disclosure>
            {loading ? <ActivityIndicator color={colors.primary}/> : null}
            {noticeError ? <Banner tone="danger" title="Nie pobrano komunikatów" description={noticeError}/> : null}
            {readError ? <Banner tone="warning" title="Nieznany stan przeczytania" description={`${readError} Wyświetlamy wszystkie pasujące komunikaty. Ponów odczyt przed oznaczaniem wersji.`}/> : null}
            {saveError ? <Banner tone="warning" title="Nie zapisano oznaczenia wersji" description={saveError}/> : null}
            {notices !== null ? <Text style={styles.hint}>Wyświetlane komunikaty: {visible.length}/{notices.length}</Text> : null}
        </View>}
        renderItem={({item}) => {
            const read = reads !== null && announcementIsRead(item, reads);
            return <Card>
                <View style={styles.wrap}><Pill label={ANNOUNCEMENT_SEVERITIES[item.severity]} tone={item.severity === "CRITICAL" ? "danger" : item.severity === "WARNING" ? "warning" : "info"}/>
                    <Pill label={reads === null ? "Stan przeczytania nieznany" : read ? "Przeczytana wersja" : "Nowa wersja"} tone={read ? "neutral" : "info"}/></View>
                <Text style={styles.title}>{item.title || "Komunikat operatora"}</Text><Text selectable style={styles.message}>{item.message}</Text>
                <Text style={styles.hint}>Wersja z {dateLabel(item.updatedAt)}</Text>
                {item.validFrom ? <Text style={styles.hint}>Obowiązuje od: {dateLabel(item.validFrom)}</Text> : null}
                {item.validTo ? <Text style={styles.hint}>Obowiązuje do: {dateLabel(item.validTo)}</Text> : null}
                <Button label={read ? "Oznacz jako nieprzeczytane" : "Oznacz wersję jako przeczytaną"} icon="check" variant="secondary" loading={saving === item.id} disabled={loading || reads === null || saving !== null} onPress={() => markRead(item)}/>
            </Card>;
        }}
        ListEmptyComponent={!loading && notices !== null ? <Text style={styles.hint}>{query || view === "UNREAD" ? "Brak komunikatów pasujących do wyboru." : "Brak bieżących komunikatów dla Twojego konta."}</Text> : undefined}/>;
}
const styles = StyleSheet.create({content: {padding: spacing.lg, gap: spacing.lg, width: "100%", maxWidth: 760, alignSelf: "center"}, group: {gap: spacing.md}, wrap: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm}, title: {color: colors.text, fontSize: 20, lineHeight: 27, fontWeight: "600"}, message: {color: colors.textSecondary, fontSize: 15, lineHeight: 23}, hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19}});
