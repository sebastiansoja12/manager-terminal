import {router, useFocusEffect} from "expo-router";
import React, {useCallback, useRef, useState} from "react";
import {ScrollView, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {useTerminal} from "../../state/TerminalContext";
import {readJson, writeJson} from "../../state/storage";
import {readShortcutIds, SHORTCUT_IDS, toggleShortcut} from "../../terminal/shortcuts";
import type {ShortcutId} from "../../terminal/shortcuts";
import {outboxItemCount} from "../../terminal/outbox";
import {Banner, Button, Card, Chip, Disclosure, Pill, ScreenHeading, SectionLabel, Tile} from "../../ui/components";
import {SHORTCUT_META} from "../../ui/shortcutMeta";
import {colors, spacing} from "../../ui/theme";

export default function MoreScreen() {
    const {serverUrl, user} = useTerminal();
    const key = `terminal.home-shortcuts.${JSON.stringify([serverUrl, user?.userId.value])}`;
    return <MoreWorkspace key={key} shortcutKey={key}/>;
}
function MoreWorkspace({shortcutKey}: {shortcutKey: string}) {
    const insets = useSafeAreaInsets();
    const {
        user, device, updateRequired, outbox, connection,
        logout, outboxPaused, outboxPauseSaveError,
    } = useTerminal();
    const [signingOut, setSigningOut] = useState(false);
    const [shortcuts, setShortcuts] = useState<ShortcutId[]>([]);
    const shortcutsRef = useRef<ShortcutId[]>([]);
    const [shortcutsReady, setShortcutsReady] = useState(false);
    const [shortcutError, setShortcutError] = useState<string | null>(null);
    const [shortcutSaveFailed, setShortcutSaveFailed] = useState(false);
    const shortcutWriteError = useRef(false);
    const shortcutWrites = useRef(Promise.resolve());
    const shortcutVersion = useRef(0);
    useFocusEffect(useCallback(() => {
        let active = true;
        void (async () => {
            await shortcutWrites.current;
            const saved = shortcutWriteError.current ? shortcutsRef.current : readShortcutIds(await readJson<unknown>(shortcutKey, []));
            if (active) { shortcutsRef.current = saved; setShortcuts(saved); setShortcutsReady(true); }
        })();
        return () => { active = false; };
    }, [shortcutKey]));
    const saveShortcuts = (next: ShortcutId[]) => {
        const current = ++shortcutVersion.current;
        shortcutWrites.current = shortcutWrites.current.then(() => writeJson(shortcutKey, next, true))
            .then(() => { if (current === shortcutVersion.current) { shortcutWriteError.current = false; setShortcutSaveFailed(false); setShortcutError(null); } })
            .catch(() => { if (current === shortcutVersion.current) { shortcutWriteError.current = true; setShortcutSaveFailed(true); setShortcutError("Nie zapisano skrótów na urządzeniu. Ponów zapis, aby zachować wybór."); } });
    };
    const changeShortcut = (id: ShortcutId) => {
        if (!shortcutsReady) { return; }
        try {
            const next = toggleShortcut(shortcutsRef.current, id);
            shortcutsRef.current = next; setShortcuts(next); saveShortcuts(next);
        } catch (exception) { setShortcutError((exception as Error).message); }
    };
    const queuedCount = outboxItemCount(outbox);
    const department = device?.departmentCode || user?.departmentCode;


    const signOut = async () => {
        setSigningOut(true);
        try {
            await logout();
            router.replace("/login");
        } finally {
            setSigningOut(false);
        }
    };

    return <ScrollView contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}>
        <ScreenHeading eyebrow="Twój terminal" title="Więcej" subtitle="Narzędzia, zapisane dane i konto"/>
        <Card>
            <Text style={styles.name}>{[user?.firstName, user?.lastName].filter(Boolean).join(" ") || user?.username}</Text>
            <View style={styles.wrap}><Pill label={department ? `Oddział ${department}` : "Operator"}/><Pill dot tone={connection === "online" ? "success" : "warning"} label={connection === "online" ? "Połączono" : "Sprawdź połączenie"}/></View>
            <Tile icon="device" title={device?.deviceId || "To urządzenie"} subtitle={updateRequired ? "Dostępna aktualizacja" : "Informacje i aktywacja"} onPress={() => router.push("/device")} style={styles.menuRow}/>
        </Card>
        {outbox.length || outboxPaused || outboxPauseSaveError ? <Banner tone="warning" title={outboxPaused ? "Kolejka wstrzymana" : `Paczki do wysłania: ${queuedCount}`}
            description={outboxPauseSaveError ? "Nie zapisano ustawienia kolejki. Sprawdź stan w historii." : "Sprawdź niewysłane operacje w historii."}
            action={{label: "Otwórz kolejkę", onPress: () => router.push({pathname: "/history", params: {queued: "1"}})}}/> : null}
        <View style={styles.group}>
            <SectionLabel>Paczki i magazyn</SectionLabel>
            <Card style={styles.menu}>
                <Tile icon="search" title="Sprawdź przesyłkę" subtitle="Status i historia paczki" onPress={() => router.push("/shipment-lookup")} style={styles.menuRow}/>
                <Tile icon="scanLine" title="Statusy wielu paczek" onPress={() => router.push("/batch-lookup")} style={styles.menuRow}/>
                <Tile icon="pallet" title="Kontrola palety" onPress={() => router.push("/pallet-check")} style={styles.menuRow}/>
                <Tile icon="package" title="Sprawdź paletę" onPress={() => router.push("/pallet-lookup")} style={styles.menuRow}/>
            </Card>
        </View>
        <View style={styles.group}>
            <SectionLabel>Organizacja pracy</SectionLabel>
            <Card style={styles.menu}>
                <Tile icon="list" title="Moje dostawy" onPress={() => router.push("/deliveries")} style={styles.menuRow}/>
                <Tile icon="alert" title="Dostawy wymagające uwagi" onPress={() => router.push({pathname: "/deliveries", params: {attention: "1"}})} style={styles.menuRow}/>
                <Tile icon="truck" title="Moje auto" onPress={() => router.push("/vehicle")} style={styles.menuRow}/>
                <Tile icon="mapPin" title="Punkty odbioru" onPress={() => router.push("/pickup-points")} style={styles.menuRow}/>
                <Tile icon="info" title="Komunikaty i stan systemu" subtitle="Informacje operatora i prace serwisowe" onPress={() => router.push("/announcements")} style={styles.menuRow}/>
                <Tile icon="message" title="Czat z zespołem" onPress={() => router.push("/chat")} style={styles.menuRow}/>
                <Tile icon="check" title="Podsumowanie dnia" onPress={() => router.push("/day-summary")} style={styles.menuRow}/>
            </Card>
        </View>
        <View style={styles.group}>
            <SectionLabel>Zapisane na terminalu</SectionLabel>
            <Card style={styles.menu}>
                <Tile icon="history" title="Historia i kolejka wysyłek" badge={outbox.length ? String(outbox.length) : null} onPress={() => router.push("/history")} style={styles.menuRow}/>
                <Tile icon="mapPin" title="Wskazówki do adresów" subtitle="Twoje wskazówki dojazdu i wejścia" onPress={() => router.push("/address-notes")} style={styles.menuRow}/>
                <Tile icon="message" title="Robocze notatki" subtitle="Dostawy i zgłoszenia" onPress={() => router.push("/delivery-drafts")} style={styles.menuRow}/>
                <Tile icon="list" title="Moje procesy" onPress={() => router.push("/processes")} style={styles.menuRow}/>
            </Card>
        </View>
        <Disclosure title="Dostosuj szybkie skróty" hint="Do czterech narzędzi na ekranie Dzisiaj">
            <View style={styles.wrap}>{SHORTCUT_IDS.map((id) => <Chip key={id} label={SHORTCUT_META[id].label} selected={shortcuts.includes(id)} onPress={() => changeShortcut(id)}/>)}</View>
            {!shortcutsReady ? <Text style={styles.hint}>Wczytywanie skrótów…</Text> : null}
            {shortcutError ? <Banner tone="warning" title="Sprawdź ustawienie skrótów" description={shortcutError} action={shortcutSaveFailed ? {label: "Ponów zapis", onPress: () => saveShortcuts(shortcutsRef.current)} : null}/> : null}
        </Disclosure>
        <Card style={styles.menu}>
            <Tile icon="settings" title="Ustawienia pracy" onPress={() => router.push("/settings")} style={styles.menuRow}/>
            <Tile icon="info" title="Diagnostyka" onPress={() => router.push("/diagnostics")} style={styles.menuRow}/>
        </Card>
        <Button label="Wyloguj się" icon="logout" variant="ghost" onPress={signOut} loading={signingOut}/>
    </ScrollView>;
}
const styles = StyleSheet.create({
    content: {padding: spacing.lg, gap: spacing.xl, width: "100%", maxWidth: 760, alignSelf: "center"},
    name: {color: colors.text, fontSize: 20, fontWeight: "700"},
    wrap: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    group: {gap: spacing.md}, menu: {padding: 0, gap: 0, overflow: "hidden"},
    menuRow: {borderWidth: 0, borderRadius: 0, borderBottomWidth: 1, borderBottomColor: colors.background, minHeight: 64},
    hint: {color: colors.textMuted, fontSize: 13},
});
