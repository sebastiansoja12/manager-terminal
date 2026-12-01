import {router, Stack, useFocusEffect, useLocalSearchParams} from "expo-router";
import React, {useCallback, useRef, useState} from "react";
import {ActivityIndicator, Linking, Platform, ScrollView, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ApiError, ManagerClient} from "../api/client";
import {useTerminal} from "../state/TerminalContext";
import {readJson, writeJson} from "../state/storage";
import {isTransientSendError} from "../terminal/outbox";
import {
    PICKUP_POINT_TYPE_LABELS,
    PickupPoint,
    SHIPMENT_SIZE_LABELS,
    acceptsCollection,
    pickupPointAddress,
    pickupPointState,
    pickupPointNavigationUrl,
    pickupPointTodayIndex,
    pickupPointTodayHours,
    pickupPointCacheKey,
    readPickupPointCache,
    weeklyHours,
} from "../terminal/pickupPoints";
import {Banner, Button, Card, Pill, SectionLabel} from "../ui/components";
import {colors, spacing, typography} from "../ui/theme";

function Row({label, value}: {label: string; value?: string | null}) {
    if (!value) {
        return null;
    }
    return (
        <View style={styles.row}>
            <Text style={styles.rowLabel}>{label}</Text>
            <Text style={styles.rowValue}>{value}</Text>
        </View>
    );
}

export default function PickupPointScreen() {
    const {client, user, serverUrl} = useTerminal();
    const {pickupPointId, name} = useLocalSearchParams<{pickupPointId: string; name?: string}>();
    return client && user && pickupPointId ? <PickupPointWorkspace key={JSON.stringify([serverUrl, user.userId.value, pickupPointId])} client={client} pointId={pickupPointId} name={name} cacheKey={pickupPointCacheKey(serverUrl, user.userId.value)}/>
        : <Banner tone="warning" title="Zaloguj się i wybierz punkt odbioru"/>;
}
function PickupPointWorkspace({client, pointId, name, cacheKey}: {client: ManagerClient; pointId: string; name?: string; cacheKey: string}) {
    const insets = useSafeAreaInsets();
    const [point, setPoint] = useState<PickupPoint | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);
    const [cachedAt, setCachedAt] = useState<string | null>(null);
    const focused = useRef(false);
    const generation = useRef(0);

    const fetchPoint = useCallback(async () => {
        const current = ++generation.current;
        const active = () => focused.current && generation.current === current;
        setRefreshing(true);
        try {
            const loaded = await client.pickupPoint(pointId);
            if (active()) { setPoint(loaded); setError(null); setCachedAt(null); }
        } catch (exception) {
            if (active()) {
                if (isTransientSendError(exception)) {
                    const snapshot = readPickupPointCache(await readJson<unknown>(cacheKey, null));
                    if (!active()) { return; }
                    const saved = snapshot?.points.find((candidate) => candidate.pickupPointId.value === pointId);
                    if (snapshot && saved) { setPoint(saved); setError(null); setCachedAt(snapshot.savedAt); return; }
                    setPoint(null); setCachedAt(null);
                }
                setError(exception instanceof ApiError && exception.status === 404 ? "Punkt odbioru nie istnieje lub został usunięty." : (exception as Error).message);
                if (exception instanceof ApiError && [401, 403, 404].includes(exception.status)) {
                    setPoint(null); setCachedAt(null); await writeJson(cacheKey, null);
                }
            }
        } finally { if (active()) { setLoading(false); setRefreshing(false); } }
    }, [client, pointId, cacheKey]);
    useFocusEffect(useCallback(() => {
        focused.current = true; void fetchPoint();
        return () => { focused.current = false; generation.current++; };
    }, [fetchPoint]));

    const retry = () => {
        void fetchPoint();
    };

    if (loading) {
        return <ActivityIndicator style={styles.loader} color={colors.primary}/>;
    }

    if (!point) {
        return (
            <View style={styles.content}>
                <Stack.Screen options={{title: name || "Punkt odbioru"}}/>
                <Banner tone="danger" title="Nie udało się pobrać punktu" description={error} action={{label: "Ponów", onPress: retry}}/>
            </View>
        );
    }

    const state = pickupPointState(point);
    const hours = weeklyHours(point);
    const phone = point.contact?.telephoneNumber;
    const todayIndex = pickupPointTodayIndex(point);
    const todayHours = pickupPointTodayHours(point);

    return (
        <ScrollView style={styles.root} contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}>
            <Stack.Screen options={{title: point.name}}/>
            <Button label="Odśwież dane punktu" icon="refresh" variant="secondary" loading={refreshing} onPress={retry}/>
            {cachedAt ? <Banner tone="warning" title={`Dane punktu offline z ${new Date(cachedAt).toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit"})}`}
                description="Adres, kontakt i instrukcje pochodzą z zapisanej kopii. Godziny otwarcia, bieżąca dostępność i warunki obsługi nie zostały potwierdzone."/> : null}
            {error ? <Banner tone="warning" title="Nie odświeżono danych punktu" description={error}/> : null}
            {actionError ? <Banner tone="warning" title="Nie otwarto aplikacji" description={actionError}/> : null}
            <Button label="Moje dostawy do tego punktu" icon="list" variant="secondary" onPress={() => router.push({pathname: "/deliveries", params: {pickupPointId: pointId, pointName: point.name}})}/>
            <View style={styles.pills}>
                <Pill label={PICKUP_POINT_TYPE_LABELS[point.type]}/>
                <Pill tone={state.tone} dot label={state.label}/>
                {acceptsCollection(point) ? <Pill tone="info" label="Przyjmuje paczki do odbioru"/> : null}
            </View>
            {point.statusReason ? <Banner tone="warning" title="Uwaga" description={point.statusReason}/> : null}

            <Card>
                <SectionLabel>Adres</SectionLabel>
                <Text selectable style={styles.address}>{pickupPointAddress(point)}</Text>
                {point.accessInstructions ? <Text style={styles.instructions}>{point.accessInstructions}</Text> : null}
                <View style={styles.actions}>
                    <Button label="Nawiguj" icon="navigate" disabled={refreshing || Boolean(error)} onPress={() => { void Linking.openURL(pickupPointNavigationUrl(point, Platform.OS)).catch(() => setActionError("Nie udało się otworzyć nawigacji")); }} style={styles.action}/>
                    {phone ? (
                        <Button label="Zadzwoń" icon="phone" variant="secondary" onPress={() => { void Linking.openURL(`tel:${phone}`).catch(() => setActionError("Nie udało się otworzyć telefonu")); }}
                                style={styles.action}/>
                    ) : null}
                </View>
            </Card>

            {hours.length ? (
                <Card>
                    <SectionLabel>Harmonogram tygodniowy</SectionLabel>
                    <Row label="Strefa czasu" value={point.openingSchedule?.timeZone}/>
                    {todayHours ? <Banner tone={todayHours.exception ? "warning" : "info"} title={`Dzisiaj: ${todayHours.hours}`}
                        description={todayHours.exception ? `Na ${todayHours.date.split("-").reverse().join(".")} obowiązuje wyjątek od harmonogramu tygodniowego.` : "Według lokalnej daty i godzin punktu."}/> : null}
                    {hours.map((entry, index) => (
                        <View key={entry.day} style={styles.hoursRow}>
                            <Text style={[styles.day, index === todayIndex && styles.today]}>{entry.label}</Text>
                            <Text style={[styles.hours, index === todayIndex && styles.today]}>{entry.hours}</Text>
                        </View>
                    ))}
                </Card>
            ) : null}

            <Card>
                <SectionLabel>Szczegóły</SectionLabel>
                <Row label="Kod punktu" value={point.code}/>
                <Row label="Oddział" value={point.department?.code}/>
                <Row label="Rozmiary paczek" value={point.servicePolicy?.allowedShipmentSizes
                    .map((size) => SHIPMENT_SIZE_LABELS[size]).join(", ")}/>
                <Row label="Towary niebezpieczne" value={point.servicePolicy
                    ? (point.servicePolicy.acceptsDangerousGoods ? "Przyjmuje" : "Nie przyjmuje")
                    : null}/>
                <Row label="E-mail" value={point.contact?.email}/>
                <Row label="Telefon" value={phone}/>
            </Card>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1, backgroundColor: colors.background},
    loader: {flex: 1, backgroundColor: colors.background},
    content: {padding: spacing.lg, gap: spacing.md},
    pills: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    address: {color: colors.text, fontSize: 17, fontWeight: "700"},
    instructions: {color: colors.textSecondary, fontSize: 14, marginTop: spacing.sm},
    actions: {flexDirection: "row", gap: spacing.sm, marginTop: spacing.md},
    action: {flex: 1},
    hoursRow: {flexDirection: "row", justifyContent: "space-between", paddingVertical: 6},
    day: {color: colors.textMuted, fontSize: 15, width: 56},
    hours: {color: colors.text, fontSize: 15, ...typography.code},
    today: {color: colors.primary, fontWeight: "800"},
    row: {flexDirection: "row", justifyContent: "space-between", gap: spacing.md, paddingVertical: 6},
    rowLabel: {color: colors.textMuted, fontSize: 14},
    rowValue: {color: colors.text, fontSize: 14, fontWeight: "600", flexShrink: 1, textAlign: "right"},
});
