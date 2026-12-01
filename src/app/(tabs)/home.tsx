import {router, useFocusEffect} from "expo-router";
import React, {useCallback, useMemo, useState} from "react";
import {Pressable, ScrollView, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {useTerminal} from "../../state/TerminalContext";
import {readJson} from "../../state/storage";
import {dayStats, outboxItemCount} from "../../terminal/outbox";
import {readShortcutIds} from "../../terminal/shortcuts";
import type {ShortcutId} from "../../terminal/shortcuts";
import {Banner, Button, Card, IconButton, SectionLabel, SegmentedControl, Tile} from "../../ui/components";
import {Icon} from "../../ui/Icon";
import {SHORTCUT_META} from "../../ui/shortcutMeta";
import {colors, radius, spacing} from "../../ui/theme";

const PHASES = {
    PREPARE: {step: "01", label: "Przed wyjazdem", title: "Kontrola\nzaładunku", description: "Porównaj paczki w aucie z przypisanymi dostawami.", action: "Rozpocznij kontrolę", href: "/load-check", icon: "truck"},
    DELIVER: {step: "02", label: "W trasie", title: "Dostawy\nna trasie", description: "Przystanki, paczki i nawigacja w jednym miejscu.", action: "Otwórz moją trasę", href: "/my-route", icon: "navigate"},
    FINISH: {step: "03", label: "Koniec pracy", title: "Podsumowanie\ndnia", description: "Sprawdź otwarte dostawy i niewysłane operacje.", action: "Podsumuj dzień", href: "/day-summary", icon: "check"},
} as const;
type Phase = keyof typeof PHASES;


export default function HomeScreen() {
    const insets = useSafeAreaInsets();
    const {user, device, serverUrl, connection, pending, history, outbox, retrying, retryOutbox, outboxPaused, outboxPauseSaveError, updateRequired} = useTerminal();
    const [phase, setPhase] = useState<Phase>("PREPARE");
    const [shortcuts, setShortcuts] = useState<ShortcutId[]>([]);
    const [shortcutError, setShortcutError] = useState(false);
    const shortcutKey = `terminal.home-shortcuts.${JSON.stringify([serverUrl, user?.userId.value])}`;
    useFocusEffect(useCallback(() => {
        let active = true;
        readJson<unknown>(shortcutKey, [], true).then((saved) => {
            if (active) { setShortcuts(readShortcutIds(saved)); setShortcutError(false); }
        }).catch(() => { if (active) { setShortcutError(true); } });
        return () => { active = false; };
    }, [shortcutKey]));
    const stats = useMemo(() => dayStats(history), [history]);
    const queuedCount = outboxItemCount(outbox);
    const unsent = Object.values(pending).reduce((total, codes) => total + codes.length, 0) + queuedCount;
    const blocked = outbox.filter((entry) => entry.blocked).length;
    const current = PHASES[phase];
    const name = user?.firstName || user?.username || "Operatorze";
    const department = device?.departmentCode || user?.departmentCode;
    return <ScrollView contentContainerStyle={[styles.content, {paddingTop: insets.top + spacing.lg}]}>
        <View style={styles.masthead}>
            <View style={styles.greeting}>
                <Text style={styles.date}>{new Date().toLocaleDateString("pl-PL", {weekday: "long", day: "numeric", month: "long"})}</Text>
                <Text accessibilityRole="header" style={styles.title}>Cześć, {name}</Text>
            </View>
            <IconButton icon="info" label="Komunikaty i stan systemu" onPress={() => router.push("/announcements")} size={44}/>
            <IconButton icon="search" label="Znajdź paczkę" onPress={() => router.push("/shipment-lookup")} size={46}/>
        </View>
        <View style={styles.connection}>
            <View style={[styles.dot, {backgroundColor: connection === "online" ? colors.success : colors.warning}]}/>
            <Text style={styles.connectionText}>{connection === "online" ? "Terminal online" : connection === "offline" ? "Praca bez sieci" : "Łączenie…"}{department ? `  ·  ${department}` : ""}</Text>
        </View>
        {updateRequired ? <Banner tone="warning" title="Dostępna aktualizacja" action={{label: "Sprawdź urządzenie", onPress: () => router.push("/device")}}/> : null}
        {outbox.length || outboxPaused || outboxPauseSaveError ? <Banner tone={blocked ? "danger" : "warning"}
            title={blocked ? `Wysyłki wymagające uwagi: ${blocked}` : outboxPaused ? "Automatyczna wysyłka wstrzymana" : `Paczki do wysłania: ${queuedCount}`}
            description={outboxPauseSaveError ? "Nie zapisano ustawienia kolejki. Otwórz historię i ponów zapis." : outboxPaused ? "Kolejkę możesz wznowić w historii." : "Operacje są zapisane na tym terminalu."}
            action={{label: "Otwórz kolejkę", onPress: () => router.push({pathname: "/history", params: {queued: "1"}})}}/> : null}
        <SegmentedControl<Phase> value={phase} onChange={setPhase} options={[
            {value: "PREPARE", label: "Przed trasą"}, {value: "DELIVER", label: "W trasie"}, {value: "FINISH", label: "Po trasie"},
        ]}/>
        <View style={styles.hero}>
            <View style={styles.heroTop}><Text style={styles.heroEyebrow}>{current.step} / {current.label}</Text><Icon name={current.icon} size={24} color={colors.accent}/></View>
            <Text style={styles.heroTitle}>{current.title}</Text>
            <Text style={styles.heroDescription}>{current.description}</Text>
            <Pressable accessibilityRole="button" onPress={() => router.push(current.href)} style={({pressed}) => [styles.heroAction, pressed && {opacity: 0.8}]}>
                <Text style={styles.heroActionText}>{current.action}</Text><Icon name="arrowRight" size={20} color={colors.accentText}/>
            </Pressable>
        </View>
        <View style={styles.group}>
            <SectionLabel>{phase === "PREPARE" ? "Przygotowanie do trasy" : phase === "DELIVER" ? "Podczas doręczeń" : "Zanim się wylogujesz"}</SectionLabel>
            <Card style={styles.taskList}>
                {phase === "PREPARE" ? <>
                    <Tile icon="truck" title="Pojazd i dokumenty" subtitle="Sprawdź przypisane auto" onPress={() => router.push("/vehicle")} style={styles.task}/>
                    <Tile icon="list" title="Przypisane dostawy" subtitle="Zobacz, co masz do obsłużenia" onPress={() => router.push("/deliveries")} style={styles.task}/>
                </> : phase === "DELIVER" ? <>
                    <Tile icon="list" title="Moje dostawy" subtitle="Paczki, odbiorcy i próby doręczenia" onPress={() => router.push("/deliveries")} style={styles.task}/>
                    <Tile icon="mapPin" title="Punkty odbioru" subtitle="Adresy i godziny otwarcia" onPress={() => router.push("/pickup-points")} style={styles.task}/>
                </> : <>
                    <Tile icon="upload" title="Historia i niewysłane operacje" badge={outbox.length ? String(outbox.length) : null} onPress={() => router.push("/history")} style={styles.task}/>
                    <Tile icon="message" title="Robocze notatki" subtitle="Zachowane opisy i komentarze" onPress={() => router.push("/delivery-drafts")} style={styles.task}/>
                </>}
            </Card>
            {phase === "FINISH" && outbox.length && !blocked ? <Button label="Ponów wysyłkę kolejki" icon="upload" variant="secondary" loading={retrying} onPress={() => { void retryOutbox(); }}/> : null}
        </View>
        {shortcuts.length ? <View style={styles.group}><SectionLabel>Twoje skróty</SectionLabel><View style={styles.shortcuts}>{shortcuts.map((id) => <Button key={id} label={SHORTCUT_META[id].label} icon={SHORTCUT_META[id].icon} variant="secondary" style={styles.shortcut} onPress={() => router.push(`/${id}`)}/>)}</View></View> : null}
        {shortcutError ? <Banner tone="warning" title="Nie odczytano Twoich skrótów" action={{label: "Otwórz narzędzia", onPress: () => router.navigate("/more")}}/> : null}
        <View style={styles.group}>
            <SectionLabel>Dzisiaj na tym terminalu</SectionLabel>
            <View style={styles.metrics}>
                <View style={styles.metric}><Text style={styles.metricValue}>{stats.sent}</Text><Text style={styles.metricLabel}>wysłanych paczek</Text></View>
                <View style={styles.metric}><Text style={styles.metricValue}>{stats.delivered}</Text><Text style={styles.metricLabel}>doręczonych</Text></View>
                <View style={styles.metric}><Text style={[styles.metricValue, unsent > 0 && {color: colors.warning}]}>{unsent}</Text><Text style={styles.metricLabel}>do wysłania</Text></View>
            </View>
            {stats.failed ? <Text style={styles.failed}>{stats.failed} odrzuconych paczek — sprawdź historię wysyłek.</Text> : null}
            <Text style={styles.scope}>Z ostatnich operacji zapisanych na urządzeniu.</Text>
        </View>
    </ScrollView>;
}
const styles = StyleSheet.create({
    content: {paddingHorizontal: spacing.lg, paddingBottom: spacing.xl, gap: spacing.lg, width: "100%", maxWidth: 760, alignSelf: "center"},
    masthead: {flexDirection: "row", alignItems: "center", gap: spacing.md}, greeting: {flex: 1, gap: 6},
    date: {color: colors.textMuted, fontSize: 12}, title: {color: colors.text, fontSize: 27, lineHeight: 34, fontWeight: "700", letterSpacing: -0.9},
    connection: {flexDirection: "row", alignItems: "center", gap: 7, marginTop: -spacing.sm}, dot: {width: 6, height: 6, borderRadius: 3}, connectionText: {color: colors.textMuted, fontSize: 12},
    hero: {backgroundColor: colors.hero, padding: spacing.xl, borderRadius: radius.xl, gap: spacing.lg},
    heroTop: {flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md},
    heroEyebrow: {color: colors.heroMuted, fontSize: 11, fontWeight: "600", letterSpacing: 1, textTransform: "uppercase", flexShrink: 1},
    heroTitle: {color: colors.surface, fontSize: 32, lineHeight: 37, fontWeight: "600", letterSpacing: -1},
    heroDescription: {color: colors.heroMuted, fontSize: 14, lineHeight: 21},
    heroAction: {backgroundColor: colors.accent, borderRadius: radius.md, minHeight: 52, padding: spacing.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm},
    heroActionText: {color: colors.accentText, fontSize: 15, fontWeight: "700", flexShrink: 1},
    group: {gap: spacing.md}, taskList: {padding: 0, gap: 0, overflow: "hidden"}, task: {borderWidth: 0, borderRadius: 0, borderBottomWidth: 1, borderBottomColor: colors.background},
    metrics: {flexDirection: "row", gap: spacing.sm}, metric: {flex: 1, gap: 5}, metricValue: {color: colors.text, fontSize: 28, fontWeight: "600", fontVariant: ["tabular-nums"]}, metricLabel: {color: colors.textSecondary, fontSize: 11},
    scope: {color: colors.textMuted, fontSize: 11, lineHeight: 16}, failed: {color: colors.dangerText, fontSize: 13},
    shortcuts: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm}, shortcut: {flexGrow: 1, flexBasis: "45%"},
});
