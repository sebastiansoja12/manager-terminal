import {router, useFocusEffect, useLocalSearchParams} from "expo-router";
import React, {useCallback, useRef, useState} from "react";
import {ActivityIndicator, ScrollView, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ManagerClient} from "../api/client";
import {useTerminal} from "../state/TerminalContext";
import {DELIVERY_METHOD_LABELS, LIFECYCLE_LABELS, statusLabel} from "../terminal/deliveries";
import {DELIVERY_EVENT_LABELS, DELIVERY_HISTORY_FIELDS, DELIVERY_RELATION_LABELS, deliveryHistoryTimeline, uniqueDeliveryRelations} from "../terminal/deliveryHistory";
import type {DeliveryHistoryEntry, DeliveryHistoryField, DeliveryRelation} from "../terminal/deliveryHistory";
import {formatDateTime} from "../terminal/shipmentLookup";
import {Banner, Button, Card, Pill, SectionLabel} from "../ui/components";
import {colors, spacing} from "../ui/theme";

const valueLabel = (field: DeliveryHistoryField, value: string | boolean | number | null): string => {
    if (value === null) { return "Brak"; }
    if (field === "signatureRequired") { return value ? "Tak" : "Nie"; }
    if (field === "plannedAt") { return formatDateTime(String(value)) || "Brak"; }
    if (field === "deliveryStatus") { return statusLabel(String(value)); }
    if (field === "lifecycleStatus") { return LIFECYCLE_LABELS[value as keyof typeof LIFECYCLE_LABELS] || String(value); }
    if (field === "method") { return DELIVERY_METHOD_LABELS[String(value)] || String(value); }
    return String(value);
};

export default function DeliveryHistoryScreen() {
    const {client, user, serverUrl} = useTerminal();
    const {deliveryId} = useLocalSearchParams<{deliveryId: string}>();
    return client && user && deliveryId ? <DeliveryHistoryWorkspace key={JSON.stringify([serverUrl, user.userId.value, deliveryId])} client={client} deliveryId={deliveryId}/>
        : <Banner tone="warning" title="Zaloguj się i wybierz dostawę"/>;
}

function DeliveryHistoryWorkspace({client, deliveryId}: {client: ManagerClient; deliveryId: string}) {
    const insets = useSafeAreaInsets();
    const [history, setHistory] = useState<DeliveryHistoryEntry[]>([]);
    const [relations, setRelations] = useState<DeliveryRelation[]>([]);
    const [loading, setLoading] = useState(true);
    const [historyError, setHistoryError] = useState<string | null>(null);
    const [relationsError, setRelationsError] = useState<string | null>(null);
    const [status, setStatus] = useState<string | null>(null);
    const generation = useRef(0);
    const focused = useRef(false);
    const load = useCallback(async () => {
        const current = ++generation.current;
        setLoading(true); setHistory([]); setRelations([]); setHistoryError(null); setRelationsError(null); setStatus(null);
        try {
            const delivery = await client.delivery(deliveryId);
            if (!focused.current || generation.current !== current) { return; }
            setStatus(delivery.deliveryStatus);
            const [events, related] = await Promise.allSettled([client.deliveryHistory(deliveryId), client.relatedDeliveries(deliveryId)]);
            if (!focused.current || generation.current !== current) { return; }
            if (events.status === "fulfilled") { setHistory(events.value); }
            else { setHistoryError((events.reason as Error).message); }
            if (related.status === "fulfilled") { setRelations(uniqueDeliveryRelations(related.value, deliveryId)); }
            else { setRelationsError((related.reason as Error).message); }
        } catch (exception) {
            if (focused.current && generation.current === current) {
                setHistoryError((exception as Error).message); setRelationsError("Najpierw odczytaj dane dostawy.");
            }
        } finally {
            if (focused.current && generation.current === current) { setLoading(false); }
        }
    }, [client, deliveryId]);
    useFocusEffect(useCallback(() => {
        focused.current = true; void load();
        return () => { focused.current = false; generation.current++; };
    }, [load]));
    const timeline = deliveryHistoryTimeline(history);
    return <ScrollView contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}>
        <Text selectable style={styles.hint}>Dostawa {deliveryId}</Text>
        {status ? <Pill label={statusLabel(status)}/> : null}
        <Button label="Odśwież historię" icon="refresh" variant="secondary" loading={loading} onPress={() => { void load(); }}/>
        <Card>
            <SectionLabel>Powiązane dostawy</SectionLabel>
            {relationsError ? <Banner tone="warning" title="Nie odczytano powiązań" description={relationsError}/> : null}
            {relations.map(({relation, delivery}) => <View key={`${relation}.${delivery.id}`} style={styles.item}>
                <Text style={styles.text}>{DELIVERY_RELATION_LABELS[relation] || relation}</Text>
                <Text selectable style={styles.hint}>{delivery.targetType === "PALLET" ? "Paleta" : "Przesyłka"} {delivery.targetId}</Text>
                <Pill label={statusLabel(delivery.deliveryStatus)}/>
                <Button label="Otwórz dostawę" variant="secondary" onPress={() => router.push({pathname: "/delivery", params: {deliveryId: delivery.id}})}/>
            </View>)}
            {!loading && !relationsError && !relations.length ? <Text style={styles.hint}>Brak powiązanych dostaw.</Text> : null}
        </Card>
        <SectionLabel>Zmiany w managerze — najnowsze najpierw</SectionLabel>
        <Text style={styles.hint}>Historia pokazuje zapisane zmiany. Identyfikatory kuriera, pojazdu i punktu pochodzą z danego zdarzenia.</Text>
        {historyError ? <Banner tone="warning" title="Nie odczytano historii" description={historyError}/> : null}
        {loading ? <ActivityIndicator color={colors.primary}/> : null}
        {timeline.map(({entry, changes, initial}, index) => <Card key={`${entry.occurredAt}.${index}`}>
            <Text style={styles.title}>{DELIVERY_EVENT_LABELS[entry.eventType] || entry.eventType}</Text>
            <Text style={styles.hint}>{formatDateTime(entry.occurredAt)}{entry.userId ? ` · Operator ID: ${entry.userId}` : ""}</Text>
            {changes.map(({field, before, after}) => <View key={field} style={styles.item}>
                <Text style={styles.text}>{DELIVERY_HISTORY_FIELDS[field]}</Text>
                <Text selectable style={styles.hint}>{initial ? valueLabel(field, after) : `${valueLabel(field, before)} → ${valueLabel(field, after)}`}</Text>
            </View>)}
            {!changes.length ? <Text style={styles.hint}>Bez zmiany pól widocznych w tym zestawieniu. Szczegóły prób i komentarzy znajdziesz na karcie dostawy.</Text> : null}
        </Card>)}
        {!loading && !historyError && !history.length ? <Text style={styles.hint}>Brak zapisanej historii zmian.</Text> : null}
    </ScrollView>;
}
const styles = StyleSheet.create({
    content: {padding: spacing.lg, gap: spacing.md}, text: {color: colors.text, fontSize: 14},
    title: {color: colors.text, fontSize: 16, fontWeight: "700"},
    hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19},
    item: {gap: spacing.xs, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm},
});
