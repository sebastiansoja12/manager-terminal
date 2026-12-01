import {router, useFocusEffect, usePreventRemove} from "expo-router";
import React, {useCallback, useMemo, useRef, useState} from "react";
import {ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ApiError, ManagerClient} from "../api/client";
import {HISTORY_LIMIT, useTerminal} from "../state/TerminalContext";
import {useTracking} from "../state/TrackingContext";
import {readJsonEntries} from "../state/storage";
import {deliveryDraftPrefix, listDeliveryDrafts} from "../terminal/deliveryDraft";
import {incidentCommentDraftPrefix, listIncidentCommentDrafts, loadMyIncidents, summarizeMyIncidents} from "../terminal/incidents";
import {daySummaryReport, finishOperatorDay, summarizeLocalWork, summarizeOpenDeliveries} from "../terminal/day";
import {loadOpenAssignedDeliveries, statusLabel} from "../terminal/deliveries";
import type {Delivery} from "../terminal/deliveries";
import {dayStats} from "../terminal/outbox";
import {formatDateTime} from "../terminal/shipmentLookup";
import {Banner, Button, Card, Pill, SectionLabel} from "../ui/components";
import {ReportButton} from "../ui/ReportButton";
import {colors, modeLabel, spacing} from "../ui/theme";

export default function DaySummaryScreen() {
    const {user, client, serverUrl} = useTerminal();
    return user && client ? <DayWorkspace key={JSON.stringify([serverUrl, user.userId.value])} client={client}/>
        : <Banner tone="warning" title="Zaloguj się, aby wyświetlić podsumowanie"/>;
}

function DayWorkspace({client}: {client: ManagerClient}) {
    const insets = useSafeAreaInsets();
    const {pending, outbox, history, retrying, retryOutbox, logout, getUnfinishedWork, serverUrl, user, outboxPaused} = useTerminal();
    const {tracking, ready: trackingReady, busy: trackingBusy, error: trackingError, stop: stopTracking} = useTracking();
    const [deliveries, setDeliveries] = useState<Delivery[]>([]);
    const [trackingNumbers, setTrackingNumbers] = useState<Record<string, string>>({});
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [finishError, setFinishError] = useState<string | null>(null);
    const [updatedAt, setUpdatedAt] = useState<string | null>(null);
    const [closing, setClosing] = useState(false);
    const [draftCount, setDraftCount] = useState<number | null>(null);
    const [incidentDraftSummary, setIncidentDraftSummary] = useState<{total: number; reviewRequired: number} | null>(null);
    const [invalidDrafts, setInvalidDrafts] = useState(0);
    const [draftError, setDraftError] = useState<string | null>(null);
    const [incidentSummary, setIncidentSummary] = useState<ReturnType<typeof summarizeMyIncidents> | null>(null);
    const [incidentsAt, setIncidentsAt] = useState<string | null>(null);
    const [incidentsLoading, setIncidentsLoading] = useState(false);
    const [incidentsError, setIncidentsError] = useState<string | null>(null);
    const incidentsChecked = useRef(false);
    const incidentGeneration = useRef(0);
    const draftGeneration = useRef(0);
    const closingRef = useRef(false);
    const generation = useRef(0);
    const focused = useRef(false);
    const local = summarizeLocalWork(pending, outbox, retrying);
    const stats = useMemo(() => dayStats(history), [history]);
    const open = summarizeOpenDeliveries(deliveries);

    const disablePrevention = usePreventRemove(closing, () => {
        if (Platform.OS === "web") {
            window.alert("Trwa kończenie pracy. Zaczekaj na wynik.");
        } else {
            Alert.alert("Trwa kończenie pracy", "Zaczekaj na wynik, aby nie przerwać zamykania sesji.");
        }
    });

    const load = useCallback(async () => {
        if (closingRef.current) {
            return;
        }
        const current = ++generation.current;
        setLoading(true);
        setError(null);
        try {
            const loaded = (await loadOpenAssignedDeliveries(client)).deliveries;
            const previews = await Promise.all(loaded.slice(0, 10).map(async (delivery): Promise<[string, string]> => {
                if (delivery.targetType === "PALLET") {
                    return [delivery.id, `Paleta ${delivery.targetId}`];
                }
                try {
                    return [delivery.id, (await client.shipmentById(delivery.shipmentId!)).shipment.trackingNumber.value];
                } catch {
                    return [delivery.id, "Paczka — otwórz szczegóły dostawy"];
                }
            }));
            if (focused.current && current === generation.current) {
                setDeliveries(loaded);
                setTrackingNumbers(Object.fromEntries(previews));
                setUpdatedAt(new Date().toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit"}));
            }
        } catch (exception) {
            if (focused.current && current === generation.current) {
                setUpdatedAt(null);
                setDeliveries([]);
                setError(exception instanceof ApiError && exception.status === 404
                    ? "Nie można pobrać dostaw kuriera. Sprawdź powiązanie konta z kurierem." : (exception as Error).message);
            }
        } finally {
            if (focused.current && current === generation.current) { setLoading(false); }
        }
    }, [client]);

    const loadDrafts = useCallback(async () => {
        if (!user) { return; }
        const current = ++draftGeneration.current;
        try {
            const [deliveryEntries, incidentEntries] = await Promise.all([
                readJsonEntries(deliveryDraftPrefix(serverUrl, user.userId.value)), readJsonEntries(incidentCommentDraftPrefix(serverUrl, user.userId.value)),
            ]);
            const deliveries = listDeliveryDrafts(deliveryEntries, serverUrl, user.userId.value);
            const incidents = listIncidentCommentDrafts(incidentEntries, serverUrl, user.userId.value);
            if (focused.current && draftGeneration.current === current) {
                setDraftCount(deliveries.drafts.length + incidents.drafts.length);
                setIncidentDraftSummary({total: incidents.drafts.length, reviewRequired: incidents.drafts.filter((entry) => entry.draft.reviewRequired).length});
                setInvalidDrafts(deliveries.invalidCount + incidents.invalidCount); setDraftError(null);
            }
        } catch (exception) {
            if (focused.current && draftGeneration.current === current) { setDraftCount(null); setIncidentDraftSummary(null); setInvalidDrafts(0); setDraftError((exception as Error).message); }
        }
    }, [serverUrl, user]);

    const loadIncidentCounts = useCallback(async () => {
        if (!user || closingRef.current) { return; }
        incidentsChecked.current = true;
        const current = ++incidentGeneration.current;
        const requireCurrent = () => {
            if (!focused.current || incidentGeneration.current !== current || closingRef.current) { throw new Error("Odczyt przerwany"); }
        };
        setIncidentsLoading(true); setIncidentsError(null); setIncidentSummary(null); setIncidentsAt(null);
        try {
            const records = await loadMyIncidents({myIncidents: async (page) => { requireCurrent(); return client.myIncidents(page); }}, String(user.userId.value), () => requireCurrent());
            requireCurrent(); setIncidentSummary(summarizeMyIncidents(records)); setIncidentsAt(new Date().toISOString());
        } catch (exception) {
            if (focused.current && incidentGeneration.current === current && !closingRef.current) { setIncidentsError((exception as Error).message); }
        } finally { if (focused.current && incidentGeneration.current === current) { setIncidentsLoading(false); } }
    }, [client, user]);

    useFocusEffect(useCallback(() => {
        focused.current = true;
        void load();
        void loadDrafts();
        if (incidentsChecked.current) { void loadIncidentCounts(); }
        return () => { focused.current = false; draftGeneration.current++; incidentGeneration.current++; };
    }, [load, loadDrafts, loadIncidentCounts]));

    const confirmOutstanding = (count: number): Promise<boolean> => {
        const message = `Pozostało ${count} otwartych dostaw na dziś lub bez terminu. Uzgodnij dalszą obsługę z dyspozytorem. Wylogowanie nie zamknie tych dostaw. Kontynuować?`;
        if (Platform.OS === "web") {
            return Promise.resolve(window.confirm(message));
        }
        return new Promise((resolve) => Alert.alert("Otwarte dostawy", message, [
            {text: "Wróć do podsumowania", style: "cancel", onPress: () => resolve(false)},
            {text: "Zakończ i wyloguj", onPress: () => resolve(true)},
        ], {cancelable: true, onDismiss: () => resolve(false)}));
    };

    const finish = async () => {
        if (closingRef.current || loading || trackingBusy || !trackingReady) {
            return;
        }
        if (!getUnfinishedWork().canFinish) {
            setFinishError("Najpierw wyślij lub wyjaśnij wszystkie skany i operacje oczekujące w kolejce.");
            return;
        }
        closingRef.current = true;
        setClosing(true);
        setFinishError(null);
        try {
            const current = (await loadOpenAssignedDeliveries(client)).deliveries;
            setDeliveries(current);
            setUpdatedAt(new Date().toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit"}));
            const remaining = summarizeOpenDeliveries(current).outstandingToday;
            if (remaining && !await confirmOutstanding(remaining)) {
                return;
            }
            await finishOperatorDay({getWork: getUnfinishedWork, stopTracking, logout: () => logout(true)});
            setClosing(false);
            disablePrevention();
            router.replace("/login");
        } catch (exception) {
            setFinishError((exception as Error).message);
        } finally {
            closingRef.current = false;
            setClosing(false);
        }
    };

    return (
        <ScrollView contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}>
            <Text style={styles.title}>{new Date().toLocaleDateString("pl-PL", {weekday: "long", day: "numeric", month: "long"})}</Text>
            <Card>
                <SectionLabel>Dzisiejsza historia terminala</SectionLabel>
                <View style={styles.pills}>
                    <Pill label={`Wysłane: ${stats.sent}`}/><Pill tone="success" label={`Doręczone: ${stats.delivered}`}/>
                    <Pill tone={stats.failed ? "warning" : "neutral"} label={`Zarejestrowane błędy: ${stats.failed}`}/>
                </View>
                <Text style={styles.hint}>Statystyki z maksymalnie {HISTORY_LIMIT} ostatnich operacji tego terminala, także innych operatorów urządzenia wspólnego.</Text>
            </Card>
            <Card>
                <SectionLabel>Operacje do wysłania</SectionLabel>
                <View style={styles.pills}>
                    <Pill tone={local.pendingCount ? "warning" : "neutral"} label={`Skany: ${local.pendingCount}`}/>
                    <Pill tone={local.queueBatches ? "warning" : "neutral"} label={`Kolejka: ${local.queuedCount} szt. / ${local.queueBatches} wysyłek`}/>
                    {local.blockedBatches ? <Pill tone="danger" label={`Wymaga uwagi: ${local.blockedBatches}`}/> : null}
                    {outboxPaused ? <Pill tone="warning" label="Automatyczne ponawianie wstrzymane"/> : null}
                </View>
                {local.pendingModes.map((entry) => <Button key={entry.mode} label={`${modeLabel(entry.mode)} — ${entry.count} skanów`} variant="secondary"
                                                          disabled={closing} onPress={() => router.push({pathname: "/scanner", params: {mode: entry.mode}})}/>)}
                {local.queueBatches ? <Button label="Ponów kolejkę" icon="refresh" variant="secondary" disabled={closing || local.blockedBatches === local.queueBatches}
                                             loading={retrying} onPress={() => { void retryOutbox(); }}/> : null}
                <Button label="Historia i błędy wysyłek" icon="history" variant="secondary" disabled={closing} onPress={() => router.push("/history")}/>
            </Card>
            <Card>
                <SectionLabel>Robocze notatki dostaw i zgłoszeń</SectionLabel>
                <Text style={styles.text}>{draftCount === null ? "Nie odczytano liczby notatek." : `Zapisane notatki: ${draftCount}`}</Text>
                {incidentDraftSummary ? <Text style={styles.hint}>Komentarze zgłoszeń: {incidentDraftSummary.total} · Sprawdź historię przed ponowieniem: {incidentDraftSummary.reviewRequired}</Text> : null}
                {incidentDraftSummary?.reviewRequired ? <Button label="Sprawdź wcześniejsze próby komentarzy" icon="alert" variant="secondary" disabled={closing}
                    onPress={() => router.push({pathname: "/delivery-drafts", params: {kind: "INCIDENT", review: "1"}})}/> : null}
                {draftError ? <Banner tone="warning" title="Nie odczytano notatek" description={draftError}/> : null}
                {invalidDrafts ? <Banner tone="warning" title={`Nieczytelne notatki: ${invalidDrafts}`} description="Pozostają na urządzeniu i wymagają sprawdzenia."/> : null}
                <Text style={styles.hint}>Notatki nie są wysyłane automatycznie. Po wylogowaniu pozostaną zapisane dla tego operatora.</Text>
                <Button label="Przejrzyj robocze notatki" icon="message" variant="secondary" disabled={closing} onPress={() => router.push("/delivery-drafts")}/>
            </Card>
            <Button label="Odśwież dostawy" icon="refresh" variant="secondary" loading={loading} disabled={closing} onPress={() => { void load(); }}/>
            <Card>
                <SectionLabel>Przypisane zgłoszenia</SectionLabel>
                <Text style={styles.hint}>Sprawdź osobno sprawy wymagające dalszej obsługi. Odczyt licznika nie zmienia ich stanu.</Text>
                <Button label="Odczytaj stan moich zgłoszeń" icon="refresh" variant="secondary" disabled={closing} loading={incidentsLoading}
                    onPress={() => { void loadIncidentCounts(); }}/>
                {incidentsError ? <Banner tone="warning" title="Nie zweryfikowano zgłoszeń" description={incidentsError}/> : null}
                {incidentSummary && incidentsAt ? <>
                    <View style={styles.pills}><Pill label={`Aktywne: ${incidentSummary.active}`} tone={incidentSummary.active ? "warning" : "neutral"}/>
                        <Pill label={`Krytyczne aktywne: ${incidentSummary.critical}`} tone={incidentSummary.critical ? "danger" : "neutral"}/></View>
                    <Text style={styles.hint}>Odczyt: {formatDateTime(incidentsAt)}</Text>
                </> : !incidentsLoading && !incidentsError ? <Text style={styles.hint}>Stan przypisanych zgłoszeń nie został jeszcze odczytany.</Text> : null}
                <Button label="Przejrzyj moje zgłoszenia" icon="alert" variant="secondary" disabled={closing} onPress={() => router.push("/my-incidents")}/>
            </Card>
            {loading ? <ActivityIndicator color={colors.primary}/> : error ? <Banner tone="warning" title="Nie sprawdzono otwartych dostaw" description={error}/> : (
                <Card>
                    <SectionLabel>{`Otwarte dostawy — dane z ${updatedAt}`}</SectionLabel>
                    <View style={styles.pills}>
                        <Pill tone={open.outstandingToday ? "warning" : "neutral"} label={`Dziś lub bez terminu: ${open.outstandingToday}`}/>
                        <Pill label={`Zaplanowane na później: ${open.scheduledLater}`}/>
                        <Pill label={`Zwroty: ${open.returns}`}/><Pill label={`Palety: ${open.pallets}`}/>
                    </View>
                    {deliveries.slice(0, 10).map((delivery) => (
                        <View key={delivery.id} style={styles.row}>
                            <Text style={styles.text}>{trackingNumbers[delivery.id] || (delivery.targetType === "PALLET" ? `Paleta ${delivery.targetId}` : "Paczka — otwórz szczegóły dostawy")}</Text>
                            <Text style={styles.hint}>{statusLabel(delivery.deliveryStatus)}{delivery.plannedAt ? ` · ${formatDateTime(delivery.plannedAt)}` : " · Bez terminu"}</Text>
                            <Button label="Otwórz dostawę" variant="secondary" disabled={closing}
                                    onPress={() => router.push({pathname: "/delivery", params: {deliveryId: delivery.id}})}/>
                        </View>
                    ))}
                    {deliveries.length > 10 ? <Text style={styles.hint}>Pokazano 10 z {deliveries.length} otwartych dostaw.</Text> : null}
                    {!deliveries.length ? <Text style={styles.hint}>Brak otwartych dostaw.</Text> : null}
                    <Button label="Moje dostawy" variant="secondary" disabled={closing} onPress={() => router.push("/deliveries")}/>
                </Card>
            )}
            <Card>
                <SectionLabel>Trasa GPS</SectionLabel>
                <Text style={styles.text}>{tracking ? `Aktywna od ${formatDateTime(tracking.startedAt)}. Pozycje oczekujące: ${tracking.buffer.length}.` : "Brak aktywnej trasy GPS."}</Text>
                {trackingError ? <Banner tone="warning" title="Trasa GPS wymaga uwagi" description={trackingError}/> : null}
            </Card>
            {finishError ? <Banner tone="danger" title="Nie zakończono pracy" description={finishError}/> : null}
            <ReportButton title="Podsumowanie dnia" filename="manager-podsumowanie-dnia.txt" disabled={closing || loading}
                message={daySummaryReport({stats, historyLimit: HISTORY_LIMIT, local, outboxPaused, open: error || !updatedAt ? null : open, updatedAt, draftNotes: draftCount,
                    incidentDrafts: incidentDraftSummary,
                    assignedIncidents: incidentSummary && incidentsAt ? {...incidentSummary, loadedAt: incidentsAt} : null,
                    gps: trackingReady ? {active: Boolean(tracking), buffered: tracking?.buffer.length || 0} : null})}/>
            {!local.canFinish ? <Banner tone="warning" title="Pozostały niewysłane operacje" description="Wyślij lub wyjaśnij skany i kolejkę, zanim zakończysz pracę."/>
                : !loading && !error && !open.outstandingToday && draftCount === 0 && !invalidDrafts && !draftError && (!incidentSummary || incidentSummary.active === 0)
                    ? <Banner tone="success" title="Skany i dostawy rozliczone" description="Brak niewysłanych operacji, roboczych notatek i otwartych dostaw na dziś. Możesz zakończyć pracę."/> : null}
            <Text style={styles.hint}>Kończenie pracy ponownie sprawdzi dostawy, wyśle pozostałe pozycje GPS, zakończy trasę i sesję operatora. Otwarte dostawy pozostaną w managerze.</Text>
            <Button label="Zakończ pracę i wyloguj" icon="logout" loading={closing}
                    disabled={loading || Boolean(error) || !local.canFinish || trackingBusy || !trackingReady} onPress={() => { void finish(); }}/>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    content: {padding: spacing.lg, gap: spacing.lg},
    title: {color: colors.text, fontSize: 20, fontWeight: "800"},
    text: {color: colors.text, fontSize: 14},
    hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19},
    pills: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    row: {borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.md, gap: spacing.sm},
});
