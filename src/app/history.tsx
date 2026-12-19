import {router, useFocusEffect, useLocalSearchParams} from "expo-router";
import React, {useCallback, useMemo, useState} from "react";
import {Alert, Platform, ScrollView, StyleSheet, Text, View} from "react-native";
import {HISTORY_LIMIT, useTerminal} from "../state/TerminalContext";
import {canRestoreOutboxEntry, filterLocalOperations, historyStatus, HistoryStatus, localHistorySearchText, OutboxEntry, outboxOptionRows, outboxReport} from "../terminal/outbox";
import type {LocalHistorySearch} from "../terminal/outbox";
import {modeIsDeliveryProcess, modeIsPallet} from "../terminal/soap";
import type {HistoryEntry} from "../terminal/types";
import {Banner, Button, Card, Chip, Disclosure, Field, IconButton, SegmentedControl, Pill, PillTone, SectionLabel} from "../ui/components";
import {BarcodeCamera} from "../ui/BarcodeCamera";
import {ReportButton} from "../ui/ReportButton";
import {SignaturePreview} from "../ui/SignaturePreview";
import {formatDateTime} from "../terminal/shipmentLookup";
import {Icon, IconName} from "../ui/Icon";
import {colors, MODES, modeMeta, modeLabel, radius, spacing, typography} from "../ui/theme";

type Filter = "all" | "errors" | "queued";

const STATUS_META: Record<HistoryStatus, {label: string; tone: PillTone; icon: IconName}> = {
    ok: {label: "OK", tone: "success", icon: "check"},
    partial: {label: "Częściowo", tone: "warning", icon: "alert"},
    error: {label: "Błąd", tone: "danger", icon: "close"},
};

const iconTone: Record<PillTone, {background: string; color: string}> = {
    success: {background: colors.successSurface, color: colors.successText},
    warning: {background: colors.warningSurface, color: colors.warning},
    danger: {background: colors.dangerSurface, color: colors.dangerText},
    info: {background: colors.infoSurface, color: colors.infoText},
    neutral: {background: colors.surfaceRaised, color: colors.textSecondary},
};

const formatTime = (iso: string) => new Date(iso).toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit"});

const dayLabel = (iso: string) => {
    const date = new Date(iso);
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    if (date.toDateString() === today.toDateString()) {
        return "Dziś";
    }
    if (date.toDateString() === yesterday.toDateString()) {
        return "Wczoraj";
    }
    return date.toLocaleDateString("pl-PL", {weekday: "long", day: "numeric", month: "long"});
};

const confirm = (title: string, message: string, actionLabel: string, onConfirm: () => void) => {
    if (Platform.OS === "web") {
        if (window.confirm(`${title}\n\n${message}`)) {
            onConfirm();
        }
        return;
    }
    Alert.alert(title, message, [
        {text: "Anuluj", style: "cancel"},
        {text: actionLabel, style: "destructive", onPress: onConfirm},
    ]);
};

function RowIcon({tone, icon}: {tone: PillTone; icon: IconName}) {
    const palette = iconTone[tone];
    return (
        <View style={[styles.rowIcon, {backgroundColor: palette.background}]}>
            <Icon name={icon} size={18} color={palette.color} strokeWidth={2.6}/>
        </View>
    );
}

function OutboxCard({entry, query}: {entry: OutboxEntry; query: string}) {
    const {retryOutbox, restoreOutboxEntry, discardOutboxEntry, retrying, pending, handoverTokenRequired} = useTerminal();
    const restorable = canRestoreOutboxEntry(entry, handoverTokenRequired);
    const [expanded, setExpanded] = useState(false);
    const [optionsExpanded, setOptionsExpanded] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);
    const pendingCount = Object.values(pending).reduce((sum, items) => sum + items.length, 0);
    const matching = query.trim() ? entry.items.filter((item) => item.code.toUpperCase().includes(query.trim().toUpperCase())) : [];
    const shown = expanded ? entry.items : (matching.length ? matching : entry.items).slice(0, 3);
    const optionRows = outboxOptionRows(entry);
    return (
        <Card style={styles.entryCard}>
            <View style={styles.entryHeader}>
                <RowIcon tone={entry.blocked ? "danger" : "warning"} icon={entry.blocked ? "alert" : "clock"}/>
                <View style={styles.flex}>
                    <Text style={styles.entryTitle}>{modeLabel(entry.mode)} · {entry.items.length} szt.</Text>
                    <Text style={styles.meta}>
                        {formatTime(entry.queuedAt)} · {entry.attempts} {entry.attempts === 1 ? "próba" : "prób"}
                    </Text>
                </View>
                <Pill tone={entry.blocked ? "danger" : "warning"} label={entry.blocked ? "Wymaga uwagi" : "Oczekuje"}/>
            </View>
            {entry.lastError ? <Text style={entry.blocked ? styles.failure : styles.meta}>{entry.lastError}</Text> : null}
            {entry.lastAttemptAt ? <Text style={styles.meta}>Ostatnia próba: {formatDateTime(entry.lastAttemptAt)}</Text> : null}
            {optionRows.length ? <Button label={optionsExpanded ? "Ukryj opcje wysyłki" : "Pokaż oryginalne opcje wysyłki"} variant="ghost"
                onPress={() => setOptionsExpanded((value) => !value)}/> : null}
            {optionsExpanded ? <View style={styles.group}>
                <Text style={styles.meta}>Dane zapisane wraz z tą wysyłką. Zmiana pól w skanerze ich nie zastępuje.</Text>
                {optionRows.map((row) => <Text selectable key={row.label} style={styles.meta}>{row.label}: {row.value}</Text>)}
                {entry.mode === "HANDOVER" && entry.options.signature ? <SignaturePreview signature={entry.options.signature}/> : null}
            </View> : null}
            {shown.map((item, index) => <Text selectable key={`${item.code}.${index}`} style={styles.meta}>{item.code}</Text>)}
            {entry.items.length > shown.length || expanded ? <Button label={expanded ? "Zwiń kody" : `Pokaż wszystkie kody (${entry.items.length})`} variant="ghost" onPress={() => setExpanded((value) => !value)}/> : null}
            <Text style={styles.meta}>Akcje dotyczą całej wysyłki, również kodów ukrytych przez wyszukiwanie.</Text>
            {actionError ? <Banner tone="warning" title="Nie zmieniono kolejki" description={actionError}/> : null}
            <View style={styles.entryActions}>
                <Button label="Ponów" icon="refresh" variant="secondary" loading={retrying} style={styles.flex}
                        onPress={() => retryOutbox(entry.id)}/>
                {restorable ? <Button label="Na listę" icon="list" variant="secondary" style={styles.flex} disabled={retrying || pendingCount > 0}
                        onPress={() => confirm("Przywrócić wysyłkę do skanera?", "Przywrócimy wszystkie kody i oryginalne opcje tej wysyłki. Bieżące pola opcji zostaną zastąpione.", "Przywróć", () => {
                            if (restoreOutboxEntry(entry.id)) { router.push({pathname: "/scanner", params: {mode: entry.mode}}); }
                            else { setActionError("Trwa wysyłanie lub masz już skany na listach. Dokończ je przed przywróceniem tej wysyłki."); }
                        })}/> : null}
                <Button label="Usuń" variant="ghost" disabled={retrying}
                        onPress={() => confirm("Usunąć wysyłkę z kolejki?", `${entry.items.length} szt. nie trafi do systemu.`, "Usuń",
                            () => { if (!discardOutboxEntry(entry.id)) { setActionError("Trwa wysyłanie kolejki. Zaczekaj na wynik."); } })}/>
            </View>
            {!restorable ? <Text style={styles.meta}>Wymagany jest kod doręczenia, więc tej wysyłki nie można wrócić na listę. Użyj „Ponów”, aby wysłać ją tak jak zapisano.</Text> : null}
            {restorable && pendingCount > 0 ? <Text style={styles.meta}>Aby przywrócić tę wysyłkę, najpierw dokończ skany na wszystkich listach.</Text> : null}
        </Card>
    );
}

function HistoryCard({entry, query}: {entry: HistoryEntry; query: string}) {
    const status = historyStatus(entry);
    const meta = STATUS_META[status];
    const failed = entry.details.filter((detail) => !detail.success);
    const [expanded, setExpanded] = useState(false);
    const search = localHistorySearchText(query.trim());
    const shown = expanded ? entry.details : search ? entry.details.filter((detail) => [detail.code, detail.message, detail.newTrackingNumber].some((value) => value && localHistorySearchText(value).includes(search))) : failed;
    return (
        <Card style={styles.entryCard}>
            <View style={styles.entryHeader}>
                <RowIcon tone={meta.tone} icon={meta.icon}/>
                <View style={styles.flex}>
                    <Text style={styles.entryTitle}>{modeLabel(entry.mode)} · {entry.itemCount} szt.</Text>
                    <Text style={styles.meta}>{formatTime(entry.sentAt)}{entry.processId ? ` · proces ${entry.processId}` : ""}</Text>
                </View>
                <Pill tone={meta.tone} label={meta.label}/>
            </View>
            {entry.summary ? <Text style={styles.meta}>{entry.summary}</Text> : null}
            {modeIsPallet(entry.mode) && entry.palletCode ? <Button label="Sprawdź paletę" icon="pallet" variant="secondary"
                onPress={() => router.push({pathname: "/pallet-lookup", params: {code: entry.palletCode!}})}/> : null}
            {entry.processId ? <Button label="Proces w systemie" icon="history" variant="secondary" onPress={() => router.push({pathname: "/process", params: {processId: entry.processId!}})}/> : null}
            {entry.details.length ? <Button label={expanded ? "Zwiń wyniki" : `Pokaż wszystkie wyniki (${entry.details.length})`} variant="ghost" onPress={() => setExpanded((value) => !value)}/>
                : <Text style={styles.meta}>Ten wynik nie zawiera listy kodów. Szczegóły mogą być dostępne w procesie w systemie.</Text>}
            {shown.map((detail, index) => (
                <View key={`${detail.code}-${index}`} style={styles.failedRow}>
                    <View style={styles.flex}>
                        <Text style={[styles.failedCode, detail.success && {color: colors.successText}]} selectable>{detail.code || "—"}</Text>
                        <Text style={styles.meta}>{detail.message || (detail.success ? "OK" : "błąd")}</Text>
                        {detail.newTrackingNumber ? <Text selectable style={styles.meta}>Nowy numer: {detail.newTrackingNumber}</Text> : null}
                    </View>
                    {!modeIsDeliveryProcess(entry.mode) && detail.code ? (
                        <Button label="Sprawdź" variant="secondary" style={styles.smallButton}
                                onPress={() => router.push({pathname: "/shipment-lookup", params: {code: detail.code}})}/>
                    ) : null}
                    {detail.newTrackingNumber ? <Button label="Nowa paczka" variant="secondary" style={styles.smallButton}
                        onPress={() => router.push({pathname: "/shipment-lookup", params: {code: detail.newTrackingNumber!}})}/> : null}
                </View>
            ))}
        </Card>
    );
}

export default function HistoryScreen() {
    const {history, outbox, clearHistory, retryOutbox, retrying, connection, outboxPaused, outboxPauseSaveError, setOutboxPaused} = useTerminal();
    const {code: initialCode, queued} = useLocalSearchParams<{code?: string; queued?: string}>();
    const [filter, setFilter] = useState<Filter>(queued === "1" || outbox.some((entry) => entry.blocked) ? "queued" : "all");
    const [query, setQuery] = useState(typeof initialCode === "string" ? initialCode : "");
    const [mode, setMode] = useState<LocalHistorySearch["mode"]>("ALL");
    const [period, setPeriod] = useState<LocalHistorySearch["period"]>("ALL");
    const [camera, setCamera] = useState(false);
    useFocusEffect(useCallback(() => () => setCamera(false), []));
    const results = useMemo(() => filterLocalOperations(history, outbox, {query, mode, period}), [history, outbox, query, mode, period]);
    const errorCount = history.filter((entry) => historyStatus(entry) !== "ok").length;
    const retryable = outbox.filter((entry) => !entry.blocked);

    const groups = useMemo(() => {
        const visible = filter === "errors" ? results.history.filter((entry) => historyStatus(entry) !== "ok") : results.history;
        const result: {label: string; entries: HistoryEntry[]}[] = [];
        for (const entry of visible) {
            const label = dayLabel(entry.sentAt);
            const group = result[result.length - 1];
            if (group && group.label === label) {
                group.entries.push(entry);
            } else {
                result.push({label, entries: [entry]});
            }
        }
        return result;
    }, [results.history, filter]);

    const showOutbox = filter !== "errors" && results.outbox.length > 0;
    const showHistory = filter !== "queued";
    const nothing = (!showOutbox || !results.outbox.length) && (!showHistory || !groups.length);

    return (
        <View style={styles.root}>
            <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
                <View style={styles.searchRow}><View style={styles.searchInput}><Field label="Szukaj w historii i kolejce" hideLabel icon="search" placeholder="Numer kodu, proces lub komunikat" value={query} onChangeText={setQuery}/></View>
                <IconButton icon={camera ? "close" : "camera"} label={camera ? "Zamknij aparat" : "Skanuj kod do wyszukania"} size={50} onPress={() => setCamera((value) => !value)}/></View>
                {camera ? <BarcodeCamera height={160} onScan={(code) => { setQuery(code.trim()); setCamera(false); }}/> : null}
                <Disclosure title="Filtry historii" hint={`${mode === "ALL" ? "Wszystkie tryby" : modeMeta(mode).label} · ${period === "ALL" ? "Cały okres" : period === "TODAY" ? "Dziś" : "7 dni"}`}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
                    <Chip label="Wszystkie tryby" selected={mode === "ALL"} onPress={() => setMode("ALL")}/>
                    {MODES.map((entry) => <Chip key={entry.mode} label={entry.label} selected={mode === entry.mode} onPress={() => setMode(entry.mode)}/>)}
                </ScrollView>
                <View style={styles.filters}>
                    <Chip label="Cały okres" selected={period === "ALL"} onPress={() => setPeriod("ALL")}/>
                    <Chip label="Dziś" selected={period === "TODAY"} onPress={() => setPeriod("TODAY")}/>
                    <Chip label="7 dni" selected={period === "WEEK"} onPress={() => setPeriod("WEEK")}/>
                    {query || mode !== "ALL" || period !== "ALL" ? <Button label="Wyczyść filtry" variant="ghost" onPress={() => { setQuery(""); setMode("ALL"); setPeriod("ALL"); }}/>: null}
                </View>
                </Disclosure>
                <Text style={styles.meta}>Lokalna historia: maksymalnie {HISTORY_LIMIT} ostatnich operacji tego terminala. Wyszukiwanie kolejki obejmuje pełne wysyłki.</Text>
                <Disclosure title="Ustawienia kolejki" hint={outboxPaused ? "Automatyczne ponawianie wstrzymane" : "Automatyczne ponawianie włączone"} defaultOpen={outboxPauseSaveError}>
                    <Pill tone={outboxPaused ? "warning" : "success"} label={outboxPaused ? "Wstrzymane" : "Włączone"}/>
                    <Text style={styles.meta}>Ustawienie dotyczy całej kolejki tego terminala. Trwająca próba może się zakończyć. Ręczne „Ponów” działa również podczas pauzy.</Text>
                    <Button label={outboxPaused ? "Wznów automatyczne ponawianie" : "Wstrzymaj automatyczne ponawianie"} variant="secondary"
                        onPress={() => setOutboxPaused(!outboxPaused)}/>
                    {outboxPauseSaveError ? <Banner tone="warning" title="Nie potwierdzono ustawienia w pamięci urządzenia"
                        description="Bieżący stan jest pokazany powyżej. Ponów zapis, aby zachować go po restarcie aplikacji."
                        action={{label: "Ponów zapis ustawienia", onPress: () => setOutboxPaused(outboxPaused)}}/> : null}
                </Disclosure>
                {retryable.length ? (
                    <Banner
                        tone="warning"
                        icon="wifiOff"
                        title={`${retryable.length} ${retryable.length === 1 ? "wysyłka czeka" : "wysyłki czekają"} na sieć`}
                        description={outboxPaused ? "Automatyczne ponawianie jest wstrzymane. Możesz ponowić wysyłkę ręcznie."
                            : connection === "offline" ? "Wyślą się same po odzyskaniu połączenia." : "Wysyłamy automatycznie co 30 s."}
                        action={retrying ? null : {label: "Ponów", onPress: () => retryOutbox()}}
                    />
                ) : null}

                <SegmentedControl value={filter} onChange={setFilter} options={[{value: "all", label: "Wszystkie"}, {value: "errors", label: `Błędy (${errorCount})`}, {value: "queued", label: `Kolejka (${outbox.length})`}]}/>


                {showOutbox ? (
                    <>
                        <SectionLabel>Kolejka offline</SectionLabel>
                        <ReportButton title="Kolejka niewysłanych operacji" filename="manager-kolejka.txt" disabled={retrying}
                            message={outboxReport(results.outbox, {totalBatches: outbox.length, paused: outboxPaused})}/>
                        {results.outbox.map((entry) => <OutboxCard key={entry.id} entry={entry} query={query}/>)}
                    </>
                ) : null}

                {showHistory ? groups.map((group) => (
                    <View key={group.label} style={styles.group}>
                        <SectionLabel>{group.label}</SectionLabel>
                        {group.entries.map((entry) => <HistoryCard key={entry.id} entry={entry} query={query}/>)}
                    </View>
                )) : null}

                {nothing ? (
                    <View style={styles.emptyBox}>
                        <Icon name="history" size={36} color={colors.textFaint}/>
                        <Text style={styles.emptyTitle}>
                            {query || mode !== "ALL" || period !== "ALL" ? "Brak operacji pasujących do filtrów" : filter === "queued" ? "Kolejka jest pusta" : filter === "errors" ? "Brak błędów" : "Nic jeszcze nie wysłano"}
                        </Text>
                    </View>
                ) : null}

                {history.length && showHistory ? (
                    <Button label="Wyczyść całą historię" icon="trash" variant="ghost"
                            onPress={() => confirm("Wyczyścić całą historię?", `Usuniemy ${history.length} zapisanych operacji, także ukrytych przez obecne wyszukiwanie i filtry.`, "Wyczyść", clearHistory)}/>
                ) : null}
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    searchRow: {flexDirection: "row", alignItems: "center", gap: spacing.sm}, searchInput: {flex: 1},
    root: {flex: 1, backgroundColor: colors.background},
    content: {padding: spacing.lg, paddingTop: spacing.sm, gap: spacing.md, paddingBottom: spacing.xl},
    flex: {flex: 1},
    filters: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    group: {gap: spacing.sm},
    entryCard: {padding: spacing.md, gap: spacing.sm},
    entryHeader: {flexDirection: "row", alignItems: "center", gap: spacing.md},
    rowIcon: {width: 40, height: 40, borderRadius: radius.md, alignItems: "center", justifyContent: "center"},
    entryTitle: {color: colors.text, fontSize: 15, fontWeight: "700"},
    meta: {color: colors.textMuted, fontSize: 13},
    failure: {color: colors.dangerText, fontSize: 13},
    entryActions: {flexDirection: "row", gap: spacing.sm},
    failedRow: {
        flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md,
        borderRadius: radius.md, backgroundColor: colors.background,
    },
    failedCode: {color: colors.dangerText, fontSize: 14, fontWeight: "600", ...typography.code},
    smallButton: {minHeight: 38, paddingHorizontal: spacing.md},
    emptyBox: {alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xxl},
    emptyTitle: {color: colors.textMuted, fontSize: 15, fontWeight: "600"},
});
