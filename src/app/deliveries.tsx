import {router, useFocusEffect, useLocalSearchParams} from "expo-router";
import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {ActivityIndicator, AppState, FlatList, Keyboard, Pressable, RefreshControl, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ApiError, ManagerClient} from "../api/client";
import {useTerminal} from "../state/TerminalContext";
import {
    DELIVERY_METHOD_LABELS,
    DELIVERY_FILTERS,
    Delivery,
    DeliveryFilter,
    DeliveryListDetails,
    DeliveryTab,
    attemptsLabel,
    deliveriesForTab,
    deliveriesForPickupPoint,
    deliveryTone,
    deliveryAttention,
    deliveryAttentionReport,
    deliveryListReport,
    isOverdue,
    filterDeliveries,
    loadAssignedDeliveries,
    loadDeliveryRouteParcel,
    statusLabel,
} from "../terminal/deliveries";
import {formatDateTime, normalizeTrackingNumber} from "../terminal/shipmentLookup";
import type {ShipmentLookupDetails} from "../terminal/shipmentLookup";
import type {PickupPoint} from "../terminal/pickupPoints";
import type {PalletDetails} from "../terminal/pallet";
import {routeAddress} from "../terminal/route";
import {BarcodeCamera} from "../ui/BarcodeCamera";
import {ReportButton} from "../ui/ReportButton";
import {Banner, Button, Chip, Disclosure, Field, IconButton, Pill, SegmentedControl} from "../ui/components";
import {Icon} from "../ui/Icon";
import {colors, radius, spacing, typography} from "../ui/theme";

function DeliveryRow({delivery, shipment, showAttention}: {delivery: Delivery; shipment?: DeliveryListDetails; showAttention: boolean}) {
    const attempts = attemptsLabel(delivery);
    const overdue = isOverdue(delivery);
    const title = shipment?.trackingNumber || (delivery.targetType === "PALLET" ? `Paleta ${delivery.targetId}` : `Przesyłka ${delivery.targetId}`);
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${title}, ${statusLabel(delivery.deliveryStatus)}`}
            onPress={() => router.push({pathname: "/delivery", params: {deliveryId: delivery.id}})}
            style={({pressed}) => [styles.row, pressed && styles.pressed]}
        >
            <View style={styles.rowText}>
                <View style={styles.rowHeader}>
                    <Text style={styles.recipient} numberOfLines={1}>{shipment?.recipient || title}</Text>
                    {delivery.type === "RETURN" ? <Pill tone="warning" label="Zwrot"/> : null}
                </View>
                {shipment?.address ? <Text style={styles.address} numberOfLines={2}>{shipment.address}</Text> : null}
                <Text selectable style={styles.code}>{title}</Text>
                {shipment?.customerReference ? <Text selectable style={styles.meta}>Referencja: {shipment.customerReference}</Text> : null}
                {showAttention ? deliveryAttention(delivery, shipment?.issue).reasons.map((reason) => <Text key={reason} style={styles.overdue}>{reason}</Text>)
                    : shipment?.issue ? <Text style={styles.overdue} numberOfLines={2}>{shipment.issue}</Text> : null}
                <View style={styles.pills}>
                    <Pill tone={deliveryTone(delivery)} dot label={statusLabel(delivery.deliveryStatus)}/>
                    {delivery.method && delivery.method !== "COURIER" ? <Pill label={DELIVERY_METHOD_LABELS[delivery.method]}/> : null}
                    {attempts ? <Pill tone="warning" label={attempts}/> : null}
                </View>
                {delivery.plannedAt ? (
                    <Text style={[styles.meta, overdue && styles.overdue]}>
                        {overdue ? "Po terminie · " : "Plan: "}{formatDateTime(delivery.plannedAt)}
                    </Text>
                ) : null}
            </View>
            <Icon name="chevronRight" size={20} color={colors.textMuted}/>
        </Pressable>
    );
}

export default function DeliveriesScreen() {
    const {client, user, serverUrl} = useTerminal();
    const {attention, pickupPointId, pointName} = useLocalSearchParams<{attention?: string; pickupPointId?: string; pointName?: string}>();
    return client && user ? <DeliveriesWorkspace key={JSON.stringify([serverUrl, user.userId.value, attention, pickupPointId])} client={client} initialFilter={attention === "1" ? "ATTENTION" : "ALL"} pickupPointId={pickupPointId} pointName={pointName}/>
        : <Banner tone="warning" title="Zaloguj się, aby wyświetlić dostawy"/>;
}

function DeliveriesWorkspace({client, initialFilter, pickupPointId, pointName}: {client: ManagerClient; initialFilter: DeliveryFilter; pickupPointId?: string; pointName?: string}) {
    const insets = useSafeAreaInsets();
    const [deliveries, setDeliveries] = useState<Delivery[]>([]);
    const [details, setDetails] = useState<Record<string, DeliveryListDetails>>({});
    const [tab, setTab] = useState<DeliveryTab>("OPEN");
    const [filter, setFilter] = useState<DeliveryFilter>(initialFilter);
    const [query, setQuery] = useState("");
    const [camera, setCamera] = useState(false);
    const [loading, setLoading] = useState(true);
    const [fetchedCount, setFetchedCount] = useState(0);
    const [refreshing, setRefreshing] = useState(false);
    const [indexing, setIndexing] = useState(false);
    const [indexedCount, setIndexedCount] = useState(0);
    const [updatedAt, setUpdatedAt] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [notSupplier, setNotSupplier] = useState(false);
    const generation = useRef(0);
    const focused = useRef(false);

    const fetchDeliveries = useCallback(async () => {
        const current = ++generation.current;
        const active = () => focused.current && current === generation.current;
        setRefreshing(true);
        setFetchedCount(0);
        setIndexing(false);
        setError(null);
        setNotSupplier(false);
        try {
            const assigned = (await loadAssignedDeliveries({
                myConfiguration: () => client.myConfiguration(),
                supplierDeliveries: async (supplierId, limit, offset) => {
                    if (!active()) { throw new Error("Odczyt przerwany"); }
                    return client.supplierDeliveries(supplierId, limit, offset);
                },
            }, (count) => { if (active()) { setFetchedCount(count); } })).deliveries;
            const loaded = pickupPointId ? deliveriesForPickupPoint(assigned, pickupPointId) : assigned;
            if (!active()) { return; }
            setDeliveries(loaded);
            setDetails({});
            setIndexedCount(0);
            setUpdatedAt(new Date().toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit"}));
            setLoading(false);
            setIndexing(true);
            const shipments = new Map<string, Promise<ShipmentLookupDetails>>();
            const points = new Map<string, Promise<PickupPoint>>();
            const pallets = new Map<string, Promise<PalletDetails>>();
            const cached = {
                shipmentById: (id: string) => {
                    if (!shipments.has(id)) { shipments.set(id, client.shipmentById(id)); }
                    return shipments.get(id)!;
                },
                pickupPoint: (id: string) => {
                    if (!points.has(id)) { points.set(id, client.pickupPoint(id)); }
                    return points.get(id)!;
                },
            };
            // Open work appears first while completed delivery details are still being read.
            const ordered = [...deliveriesForTab(loaded, "OPEN"), ...deliveriesForTab(loaded, "DONE")];
            for (let index = 0; index < ordered.length; index += 10) {
                if (!active()) { return; }
                const batch = await Promise.all(ordered.slice(index, index + 10).map(async (delivery): Promise<[string, DeliveryListDetails]> => {
                    if (delivery.targetType === "PALLET") {
                        try {
                            if (!pallets.has(delivery.targetId)) { pallets.set(delivery.targetId, client.palletById(delivery.targetId)); }
                            const pallet = await pallets.get(delivery.targetId)!;
                            return [delivery.id, {trackingNumber: pallet.trackingNumber, recipient: null, address: null, issue: null}];
                        } catch (exception) {
                            return [delivery.id, {trackingNumber: `Paleta ${delivery.targetId}`, recipient: null, address: null, issue: `Nie odczytano numeru palety: ${(exception as Error).message}`}];
                        }
                    }
                    const parcel = await loadDeliveryRouteParcel(cached, delivery);
                    return [delivery.id, {trackingNumber: parcel.trackingNumber, recipient: parcel.recipient, address: routeAddress(parcel.destination), customerReference: parcel.customerReference, issue: parcel.issue}];
                }));
                if (!active()) { return; }
                setDetails((previous) => ({...previous, ...Object.fromEntries(batch)}));
                setIndexedCount(Math.min(index + 10, ordered.length));
            }
        } catch (exception) {
            if (active()) {
                if (exception instanceof ApiError && [401, 403, 404].includes(exception.status)) {
                    setDeliveries([]); setDetails({}); setUpdatedAt(null);
                }
                if (exception instanceof ApiError && exception.status === 404) { setNotSupplier(true); }
                else { setError((exception as Error).message); }
            }
        } finally {
            if (active()) { setLoading(false); setRefreshing(false); setIndexing(false); }
        }
    }, [client, pickupPointId]);

    useFocusEffect(useCallback(() => {
        focused.current = true;
        void fetchDeliveries();
        return () => { focused.current = false; generation.current++; setCamera(false); };
    }, [fetchDeliveries]));

    useEffect(() => {
        const subscription = AppState.addEventListener("change", (state) => {
            if (state === "active" && focused.current) { void fetchDeliveries(); }
            else if (state !== "active") { setCamera(false); }
        });
        return () => subscription.remove();
    }, [fetchDeliveries]);

    const refresh = () => {
        void fetchDeliveries();
    };

    const openCount = useMemo(() => deliveriesForTab(deliveries, "OPEN").length, [deliveries]);
    const visible = useMemo(() => filterDeliveries(deliveries, details, tab, filter, query), [deliveries, details, tab, filter, query]);
    const issues = Object.values(details).filter((entry) => entry.issue).length;
    const attentionCount = deliveries.filter((delivery) => deliveryAttention(delivery, details[delivery.id]?.issue).reasons.length > 0).length;
    const clearFilters = () => { setQuery(""); setFilter("ALL"); };
    const changeTab = (next: DeliveryTab) => { setTab(next); setFilter("ALL"); };

    if (loading) {
        return <View style={styles.loader}><ActivityIndicator color={colors.primary}/><Text style={styles.meta}>Wczytywanie listy dostaw: {fetchedCount}</Text></View>;
    }

    return (
        <View style={styles.root}>
            <FlatList
                ListHeaderComponent={<View>
                    {pickupPointId ? <View style={styles.banner}>
                        <Text style={styles.recipient}>Dostawy do punktu: {pointName || "wybrany punkt"}</Text>
                        <Button label="Pokaż wszystkie moje dostawy" variant="ghost" onPress={() => router.push("/deliveries")}/>
                    </View> : null}
                    <SegmentedControl<DeliveryTab> value={tab} options={[{value: "OPEN", label: `Do zrobienia (${openCount})`}, {value: "DONE", label: `Zakończone (${deliveries.length - openCount})`}]} onChange={changeTab}/>
                    <View style={styles.search}>
                        <View style={styles.searchActions}>
                            <View style={styles.searchInput}><Field label="Szukaj dostawy" hideLabel icon="search" placeholder="Paczka, odbiorca lub adres" value={query} onChangeText={setQuery} returnKeyType="search" onSubmitEditing={() => Keyboard.dismiss()}/></View>
                            <IconButton icon={camera ? "close" : "camera"} label={camera ? "Zamknij aparat" : "Skanuj i wyszukaj"} size={50} onPress={() => setCamera((value) => !value)}/>
                        </View>
                        {camera ? <BarcodeCamera height={160} onScan={(code) => { setQuery(normalizeTrackingNumber(code)); setFilter("ALL"); setCamera(false); Keyboard.dismiss(); }}/> : null}
                    </View>
                    <Disclosure title="Filtry i raport" hint={filter === "ATTENTION" ? `Wymaga uwagi (${attentionCount})` : DELIVERY_FILTERS.find((entry) => entry.value === filter)?.label}>
                        <View style={styles.filterContent}>
                            {DELIVERY_FILTERS.map((entry) => <Chip key={entry.value} label={entry.value === "ATTENTION" ? `${entry.label} (${attentionCount})` : entry.label} selected={filter === entry.value} onPress={() => setFilter(entry.value)}/>)}
                        </View>
                        {query || filter !== "ALL" ? <Button label="Wyczyść wyszukiwanie i filtry" variant="ghost" onPress={clearFilters}/> : null}
                        {visible.length ? <ReportButton title={filter === "ATTENTION" ? "Dostawy wymagające uwagi" : "Lista wybranych dostaw"} filename={filter === "ATTENTION" ? "manager-dostawy-uwaga.txt" : "manager-lista-dostaw.txt"} disabled={refreshing || indexing || Boolean(error)} message={filter === "ATTENTION" ? deliveryAttentionReport(visible, details) : deliveryListReport(visible, details, {tab, filter, total: deliveries.length})}/> : null}
                    </Disclosure>
                    <View style={styles.banner}>
                        <Text style={styles.meta}>{`Wyniki: ${visible.length} / ${tab === "OPEN" ? openCount : deliveries.length - openCount}${updatedAt ? ` · Dane z ${updatedAt}` : ""}`}</Text>
                        {indexing ? <Text accessibilityLiveRegion="polite" style={styles.meta}>Odczytywanie numerów i adresów: {indexedCount}/{deliveries.length}. Wyniki są jeszcze uzupełniane.</Text> : null}
                        {refreshing && !indexing ? <Text accessibilityLiveRegion="polite" style={styles.meta}>Wczytywanie: {fetchedCount}</Text> : null}
                        {!indexing && issues ? <Text style={styles.overdue}>{issues} dostaw wymaga sprawdzenia danych. Odśwież listę, aby ponowić odczyt.</Text> : null}
                    </View>
                    {notSupplier ? (
                        <View style={styles.banner}>
                            <Banner tone="info" title="To konto nie jest kurierem" description="Lista dostaw jest dostępna tylko dla kurierów."/>
                        </View>
                    ) : null}
                    {error ? (
                        <View style={styles.banner}>
                            <Banner tone="danger" title="Nie udało się pobrać dostaw" description={updatedAt ? `${error}. Pokazujemy ostatnią listę z ${updatedAt}.` : error} action={{label: "Ponów", onPress: refresh}}/>
                        </View>
                    ) : null}
                </View>}
                keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
                data={visible}
                keyExtractor={(item) => item.id}
                renderItem={({item}) => (
                    <DeliveryRow delivery={item} shipment={details[item.id]} showAttention={filter === "ATTENTION"}/>
                )}
                contentContainerStyle={[styles.list, {paddingBottom: insets.bottom + spacing.lg}]}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary}/>}
                ListEmptyComponent={error || notSupplier ? undefined : (
                    <Text style={styles.empty}>{indexing ? "Trwa odczytywanie danych do wyszukiwania…" : query || filter !== "ALL" ? "Brak dostaw pasujących do wyszukiwania i filtra." : tab === "OPEN" ? "Nie masz przypisanych dostaw do realizacji." : "Brak zakończonych dostaw."}</Text>
                )}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1, backgroundColor: colors.background},
    loader: {flex: 1, backgroundColor: colors.background, alignItems: "center", justifyContent: "center", gap: spacing.md},
    tabs: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, paddingTop: spacing.sm, paddingBottom: spacing.md},
    search: {gap: spacing.sm, paddingTop: spacing.md},
    searchActions: {flexDirection: "row", alignItems: "center", gap: spacing.sm},
    searchInput: {flex: 1},
    filters: {flexGrow: 0, flexShrink: 0, marginBottom: spacing.md},
    filterContent: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    banner: {paddingVertical: spacing.md},
    list: {paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.sm, width: "100%", maxWidth: 760, alignSelf: "center"},
    row: {
        flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md,
        borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
    },
    pressed: {opacity: 0.85, transform: [{scale: 0.985}]},
    rowText: {flex: 1, gap: 4},
    rowHeader: {flexDirection: "row", alignItems: "center", gap: spacing.sm},
    code: {color: colors.text, fontSize: 16, fontWeight: "800", flexShrink: 1, ...typography.code},
    recipient: {color: colors.text, fontSize: 15, fontWeight: "600"},
    address: {color: colors.textSecondary, fontSize: 14},
    pills: {flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: 2},
    meta: {color: colors.textMuted, fontSize: 13},
    overdue: {color: colors.dangerText, fontWeight: "700"},
    empty: {color: colors.textMuted, fontSize: 14, textAlign: "center", marginTop: spacing.xl},
});
