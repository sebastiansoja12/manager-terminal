import {router, useFocusEffect, useLocalSearchParams} from "expo-router";
import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {ActivityIndicator, AppState, FlatList, Keyboard, Linking, Platform, Pressable, RefreshControl, StyleSheet, Text, View} from "react-native";
import {ApiError, ManagerClient} from "../../api/client";
import {useTerminal} from "../../state/TerminalContext";
import {readJson, writeJson} from "../../state/storage";
import {loadCourierRoute, statusLabel} from "../../terminal/deliveries";
import {filterRouteAgenda, filterRouteStops, groupRouteStops, routeAgendaCounts, ROUTE_AGENDA_FILTERS, routeOrderByPlannedTime, routePlanReport, routePlannedTime, routeStopAgenda, moveRouteStop, moveRouteStopToEdge, readRouteCache, readRouteOrder, routeNavigationUrl, routeStopPickupPoints} from "../../terminal/route";
import type {RouteAgendaFilter, RouteCache, RouteParcel, RouteStop} from "../../terminal/route";
import {isTransientSendError} from "../../terminal/outbox";
import {normalizeTrackingNumber} from "../../terminal/shipmentLookup";
import {Banner, Button, Card, Chip, Field, IconButton, Pill, Disclosure, ScreenHeading} from "../../ui/components";
import {ReportButton} from "../../ui/ReportButton";
import {RouteAreaCheck} from "../../ui/RouteAreaCheck";
import {AddressNoteLink} from "../../ui/AddressNoteLink";
import {Icon} from "../../ui/Icon";
import {BarcodeCamera} from "../../ui/BarcodeCamera";
import {colors, radius, spacing, typography} from "../../ui/theme";

export default function MyRouteScreen() {
    const {client, user, serverUrl} = useTerminal();
    const {code} = useLocalSearchParams<{code?: string}>();
    const initialCode = normalizeTrackingNumber(code);
    const day = new Date().toLocaleDateString("sv-SE");
    const orderKey = `terminal.route-order.${JSON.stringify([serverUrl, user?.userId.value, day])}`;
    const cacheKey = `terminal.route-cache.${JSON.stringify([serverUrl, user?.userId.value])}`;
    return client && user ? <RouteWorkspace key={JSON.stringify([orderKey, initialCode])} client={client} orderKey={orderKey} cacheKey={cacheKey} initialCode={initialCode}/>
        : <Banner tone="warning" title="Zaloguj się, aby wyświetlić trasę"/>;
}

function RouteWorkspace({client, orderKey, cacheKey, initialCode}: {client: ManagerClient; orderKey: string; cacheKey: string; initialCode: string}) {
    const [parcels, setParcels] = useState<RouteParcel[]>([]);
    const [order, setOrder] = useState<string[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);
    const [updatedAt, setUpdatedAt] = useState<string | null>(null);
    const [sourceReadAt, setSourceReadAt] = useState<string | null>(null);
    const [proposalLimit, setProposalLimit] = useState(3);
    const [cached, setCached] = useState(false);
    const [cacheError, setCacheError] = useState<string | null>(null);
    const [orderError, setOrderError] = useState<string | null>(null);
    const [query, setQuery] = useState(initialCode);
    const [filter, setFilter] = useState<RouteAgendaFilter>("ALL");
    const [now, setNow] = useState(() => new Date());
    const clock = useRef<ReturnType<typeof setInterval> | null>(null);
    const [camera, setCamera] = useState(false);
    const [editingOrder, setEditingOrder] = useState(false);
    const [expandedStop, setExpandedStop] = useState<string | null>(null);
    const orderRef = useRef<string[] | null>(null);
    const writes = useRef(Promise.resolve());
    const focused = useRef(false);
    const generation = useRef(0);
    const cacheRef = useRef<RouteCache | null>(null);
    const stops = useMemo(() => groupRouteStops(parcels, order), [parcels, order]);
    const visible = useMemo(() => filterRouteAgenda(filterRouteStops(stops, query), filter, now), [stops, query, filter, now]);
    const agendaCounts = useMemo(() => routeAgendaCounts(stops, now), [stops, now]);
    const proposed = useMemo(() => routeOrderByPlannedTime(stops), [stops]);
    const proposalChanged = proposed.some((stop, index) => stop.id !== stops[index].id);
    const filterLabel = ROUTE_AGENDA_FILTERS.find((entry) => entry.value === filter)!.label;
    const stopClock = useCallback(() => { if (clock.current !== null) { clearInterval(clock.current); clock.current = null; } }, []);
    const startClock = useCallback(() => {
        stopClock(); setNow(new Date());
        clock.current = setInterval(() => setNow(new Date()), 60000);
    }, [stopClock]);
    const clearFilters = () => { setQuery(""); setFilter("ALL"); };
    const positions = useMemo(() => new Map(stops.map((stop, index) => [stop.id, index])), [stops]);
    const issues = parcels.filter((parcel) => parcel.issue).length;

    const load = useCallback(async () => {
        const currentGeneration = ++generation.current;
        const currentRequest = () => focused.current && generation.current === currentGeneration;
        setLoading(true);
        setError(null);
        try {
            const stored = readRouteCache(cacheRef.current || await readJson<unknown>(cacheKey, null));
            let snapshot: RouteCache;
            let fromCache = false;
            try {
                const requireCurrent = () => { if (!currentRequest()) { throw new Error("Odczyt przerwany"); } };
                snapshot = {parcels: await loadCourierRoute({
                    myConfiguration: async () => { requireCurrent(); return client.myConfiguration(); },
                    supplierDeliveries: async (supplierId, limit, offset) => { requireCurrent(); return client.supplierDeliveries(supplierId, limit, offset); },
                    shipmentById: async (id) => { requireCurrent(); return client.shipmentById(id); },
                    pickupPoint: async (id) => { requireCurrent(); return client.pickupPoint(id); },
                }), savedAt: new Date().toISOString()};
            } catch (exception) {
                if (!stored || !isTransientSendError(exception)) {
                    throw exception;
                }
                snapshot = stored;
                fromCache = true;
            }
            const saved = orderRef.current || readRouteOrder(await readJson<unknown>(orderKey, []));
            if (currentRequest()) {
                orderRef.current = saved;
                setOrder(saved);
                cacheRef.current = snapshot;
                setParcels(snapshot.parcels);
                setCached(fromCache);
                setSourceReadAt(snapshot.savedAt);
                setUpdatedAt(new Date(snapshot.savedAt).toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit"}));
                if (!fromCache) {
                    writes.current = writes.current.then(() => writeJson(cacheKey, snapshot, true)).then(() => {
                        if (currentRequest()) { setCacheError(null); }
                    }).catch(() => {
                        if (currentRequest()) { setCacheError("Nie udało się zapisać trasy offline. Jest dostępna tylko w bieżącym widoku."); }
                    });
                }
            }
        } catch (exception) {
            if (currentRequest()) {
                const denied = exception instanceof ApiError && [401, 403, 404].includes(exception.status);
                if (denied) {
                    cacheRef.current = null;
                    setParcels([]);
                    setUpdatedAt(null); setSourceReadAt(null);
                    setCached(false);
                    writes.current = writes.current.then(() => writeJson(cacheKey, null));
                }
                setError(exception instanceof ApiError && exception.status === 404
                    ? "Nie udało się odczytać przypisania konta do kuriera." : (exception as Error).message);
            }
        } finally {
            if (currentRequest()) {
                setLoading(false);
            }
        }
    }, [client, orderKey, cacheKey]);

    useFocusEffect(useCallback(() => {
        focused.current = true;
        if (AppState.currentState === "active") { startClock(); }
        void load();
        return () => { focused.current = false; generation.current++; setCamera(false); stopClock(); };
    }, [load, startClock, stopClock]));

    useEffect(() => {
        const subscription = AppState.addEventListener("change", (state) => {
            if (state === "active" && focused.current) {
                startClock(); void load();
            }
            else if (state !== "active") { setCamera(false); stopClock(); }
        });
        return () => subscription.remove();
    }, [load, startClock, stopClock]);

    const storeOrder = (nextOrder: string[]) => {
        orderRef.current = nextOrder;
        setOrder(nextOrder);
        writes.current = writes.current.then(() => writeJson(orderKey, nextOrder, true)).then(() => setOrderError(null))
            .catch(() => setOrderError("Nie udało się zapisać kolejności. Po ponownym otwarciu może wrócić poprzedni układ."));
    };

    const navigate = async (stop: RouteStop) => {
        const url = routeNavigationUrl(stop, Platform.OS);
        if (!url || loading) {
            return;
        }
        setActionError(null);
        try {
            await Linking.openURL(url);
        } catch {
            setActionError("Nie udało się otworzyć nawigacji. Spróbuj ponownie lub sprawdź aplikację map.");
        }
    };

    const call = async (telephoneNumber: string) => {
        setActionError(null);
        try {
            await Linking.openURL(`tel:${telephoneNumber}`);
        } catch {
            setActionError("Nie udało się otworzyć telefonu. Numer znajdziesz na karcie dostawy.");
        }
    };

    const move = (stop: RouteStop, direction: -1 | 1) => {
        if (!loading) {
            storeOrder(moveRouteStop(stops, stop.id, direction).map((entry) => entry.id));
        }
    };

    return <FlatList
        data={visible} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyExtractor={(stop) => stop.id}
        contentContainerStyle={[styles.content, {paddingBottom: spacing.xl}]}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { void load(); }} tintColor={colors.primary}/>}
        ListHeaderComponent={<View style={styles.header}>
            <ScreenHeading eyebrow="Dostawy na dziś" title="Twoja trasa" subtitle={updatedAt ? `Przystanki: ${stops.length} · Dostawy: ${parcels.length}` : "Plan przystanków i przypisane paczki"}
                action={<IconButton icon="refresh" label="Odśwież trasę" disabled={loading} onPress={() => { void load(); }}/>}/>
            <View style={styles.searchRow}>
                <View style={styles.searchInput}><Field label="Znajdź przystanek" hideLabel icon="search" placeholder="Paczka, odbiorca lub adres" value={query} onChangeText={setQuery} onSubmitEditing={() => Keyboard.dismiss()} returnKeyType="search"/></View>
                <IconButton icon={camera ? "close" : "camera"} label={camera ? "Zamknij aparat" : "Skanuj paczkę do wyszukania"} onPress={() => setCamera((value) => !value)} size={50}/>
            </View>
            {camera ? <BarcodeCamera height={160} onScan={(code) => { setQuery(normalizeTrackingNumber(code)); setFilter("ALL"); setCamera(false); Keyboard.dismiss(); }}/> : null}
            {updatedAt ? <View style={styles.pills}>
                <Chip label={`Po terminie (${agendaCounts.OVERDUE})`} selected={filter === "OVERDUE"} onPress={() => setFilter(filter === "OVERDUE" ? "ALL" : "OVERDUE")}/>
                <Chip label={`Do 60 min (${agendaCounts.NEXT_HOUR})`} selected={filter === "NEXT_HOUR"} onPress={() => setFilter(filter === "NEXT_HOUR" ? "ALL" : "NEXT_HOUR")}/>
            </View> : null}
            <Disclosure title="Filtry i plan trasy" hint={`${filterLabel}${updatedAt ? ` · Przystanki: ${visible.length}/${stops.length}` : ""}`}>
                <View style={styles.pills}>{ROUTE_AGENDA_FILTERS.map((entry) => <Chip key={entry.value} label={updatedAt ? `${entry.label} (${agendaCounts[entry.value]})` : entry.label} selected={filter === entry.value} onPress={() => setFilter(entry.value)}/>)}</View>
                <Text style={styles.hint}>Liczniki dotyczą przystanków całej trasy. Pokazujemy wszystkie paczki na wybranym przystanku, także poza filtrem. Terminy bez strefy czasu porównujemy według czasu telefonu.</Text>
                <Text style={styles.hint}>Przeliczenie terminów: {now.toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit"})}. Filtr do 60 minut nie obejmuje dostaw po terminie.</Text>
                <Text style={styles.hint}>Raport zawiera adresy, numery paczek i terminy wybranych przystanków. Prywatne wskazówki pozostają poza raportem.</Text>
                <ReportButton title="Plan wybranych przystanków" filename="manager-plan-trasy.txt" disabled={loading || Boolean(error) || !updatedAt || !visible.length}
                    message={routePlanReport(visible, {totalStops: stops.length, filter, query, sourceReadAt, cached, evaluatedAt: now.toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Strefa telefonu"})}/>
                <Disclosure title="Kontrola kodów rejonu" hint="Porównanie pełnej trasy z rejonem kuriera">
                    <RouteAreaCheck client={client} parcels={parcels} sourceReadAt={sourceReadAt} cached={cached} disabled={loading || Boolean(error) || !updatedAt}/>
                </Disclosure>
                <Button label="Kontrola załadunku" icon="truck" variant="secondary" onPress={() => router.push("/load-check")}/>
                <Button label="Wszystkie moje dostawy" icon="list" variant="secondary" onPress={() => router.push("/deliveries")}/>
                {order.length ? <Button label="Przywróć kolejność według planu" variant="secondary" disabled={loading} onPress={() => storeOrder([])}/> : null}
                <Disclosure title="Propozycja kolejności według terminów" hint="Najwcześniejszy plan na każdym przystanku">
                    <Text style={styles.hint}>Propozycja obejmuje pełną trasę. Nie oblicza czasu przejazdu. Przystanki bez żadnego czytelnego terminu są na końcu; przystanki bez potwierdzonego celu nadal wymagają sprawdzenia.</Text>
                    {proposed.slice(0, proposalLimit).map((stop, index) => <View key={stop.id} style={styles.previewStop}><Text style={styles.listLabel}>{index + 1}. {stop.address || "Adres wymaga sprawdzenia"}</Text><Text style={styles.hint}>{routeStopAgenda(stop, now).earliestTime !== null ? new Date(routeStopAgenda(stop, now).earliestTime!).toLocaleString("pl-PL") : "Brak czytelnego terminu"}</Text></View>)}
                    {proposed.length > proposalLimit ? <Button label={`Pokaż kolejne przystanki (${proposed.length - proposalLimit})`} variant="ghost" onPress={() => setProposalLimit((limit) => limit + 20)}/> : null}
                    <Button label="Ustaw pełną trasę według terminów" icon="clock" variant="secondary" disabled={loading || Boolean(error) || !updatedAt || !proposalChanged} onPress={() => { storeOrder(proposed.map((stop) => stop.id)); clearFilters(); setEditingOrder(false); }}/>
                    {!proposalChanged && stops.length ? <Text style={styles.hint}>Bieżąca kolejność jest zgodna z propozycją.</Text> : null}
                </Disclosure>
                <Text style={styles.hint}>Kolejność zapisujemy na tym urządzeniu na dziś. Jej zmiana nie rejestruje próby doręczenia ani nie zmienia statusów dostaw.</Text>
            </Disclosure>
            {query.trim() || filter !== "ALL" ? <View style={styles.header}><Text style={styles.hint}>Przystanki: {visible.length}/{stops.length} · {filterLabel}. Numery i zmiany kolejności odnoszą się do pełnej trasy.</Text><Button label="Pokaż pełną trasę" variant="ghost" onPress={clearFilters}/></View> : null}
            {error ? <Banner tone="warning" title={updatedAt ? "Nie odświeżono trasy" : "Nie pobrano trasy"} description={updatedAt ? `${error}. Dane z ${updatedAt}.` : error}/> : null}
            {cached ? <Banner tone="warning" title={`Trasa offline · ${updatedAt}`} description="To zapisana kopia adresów i instrukcji. Odśwież ją po odzyskaniu połączenia."/> : null}
            {cacheError ? <Banner tone="danger" title="Nie zapisano trasy offline" description={cacheError}/> : null}
            {orderError ? <Banner tone="danger" title="Nie zapisano kolejności" description={orderError} action={{label: "Ponów zapis kolejności", onPress: () => storeOrder(orderRef.current || [])}}/> : null}
            {actionError ? <Banner tone="danger" title="Nie udało się wykonać akcji" description={actionError}/> : null}
            {issues ? <Pill tone="warning" label={`${issues} dostaw wymaga sprawdzenia danych`}/> : null}
            <View style={styles.stopHeader}>
                <Text style={styles.listLabel}>{editingOrder ? "Ustaw kolejność przystanków" : "Plan przystanków"}</Text>
                <Button label={editingOrder ? "Gotowe" : "Zmień kolejność"} variant="ghost" onPress={() => { if (!editingOrder) { clearFilters(); } setEditingOrder((value) => !value); }}/>
            </View>

        </View>}
        ListEmptyComponent={loading ? <ActivityIndicator color={colors.primary}/> : !error ? <Card><Text style={styles.address}>{query.trim() || filter !== "ALL" ? "Nie znaleziono przystanku" : "Brak przystanków do obsłużenia"}</Text><Text style={styles.hint}>{query.trim() || filter !== "ALL" ? "Zmień wyszukiwanie lub filtr trasy." : "Otwarte dostawy palet znajdziesz w Moich dostawach."}</Text></Card> : undefined}
        renderItem={({item: stop}) => {
            const index = positions.get(stop.id)!;
            const expanded = expandedStop === stop.id;
            const agenda = routeStopAgenda(stop, now);
            const pickupPoints = routeStopPickupPoints(stop);
            const recipients = [...new Set(stop.parcels.map((parcel) => parcel.recipient).filter(Boolean))].join(", ");
            return <Card style={index === 0 ? styles.nextStop : styles.stop}>
                <View style={styles.stopHeader}>
                    <View style={styles.stopIdentity}>
                        <View style={[styles.stopNumber, index === 0 && styles.nextNumber]}><Text style={styles.stopNumberText}>{String(index + 1).padStart(2, "0")}</Text></View>
                        <View style={styles.stopText}><Text style={styles.listLabel}>{index === 0 ? "Następny przystanek" : "Przystanek"}</Text><Text style={styles.hint}>Dostawy: {stop.parcels.length}{recipients ? ` · ${recipients}` : ""}</Text></View>
                    </View>
                    {editingOrder ? <View style={styles.pills}>
                        <IconButton icon="chevronUp" label={`Przesuń przystanek ${index + 1} w górę`} disabled={loading || index === 0} onPress={() => move(stop, -1)}/>
                        <IconButton icon="chevronDown" label={`Przesuń przystanek ${index + 1} w dół`} disabled={loading || index === stops.length - 1} onPress={() => move(stop, 1)}/>
                    </View> : null}
                </View>
                <Text selectable style={styles.address}>{stop.address || "Adres wymaga sprawdzenia"}</Text>
                {agenda.earliestTime !== null ? <Text style={styles.hint}>Najwcześniejszy plan: {new Date(agenda.earliestTime).toLocaleString("pl-PL")}</Text> : null}
                <View style={styles.pills}>
                    {agenda.overdue ? <Pill tone="warning" label={`Paczki po terminie: ${agenda.overdue}`}/> : null}
                    {agenda.nextHour ? <Pill tone="info" label={`Paczki do 60 min: ${agenda.nextHour}`}/> : null}
                    {agenda.invalidTime ? <Pill tone="warning" label={`Termin do sprawdzenia: ${agenda.invalidTime}`}/> : null}
                    {agenda.noTime ? <Pill label={`Bez terminu: ${agenda.noTime}`}/> : null}
                    {agenda.attention ? <Pill tone="warning" label={`Wymaga uwagi: ${agenda.attention}`}/> : null}
                </View>
                {!stop.navigationTarget ? <Text style={styles.warning}>Otwórz paczki i sprawdź cel dostawy.</Text> : null}
                <View style={styles.actions}>
                    <Button label="Nawiguj" icon="navigate" variant={index === 0 ? "primary" : "secondary"} disabled={loading || !stop.navigationTarget} onPress={() => { void navigate(stop); }} style={styles.action}/>
                    <Pressable accessibilityRole="button" accessibilityState={{expanded}} aria-expanded={expanded} onPress={() => setExpandedStop(expanded ? null : stop.id)} style={styles.expand}>
                        <Text style={styles.expandText}>{expanded ? "Zwiń paczki" : `Paczki (${stop.parcels.length})`}</Text><Icon name={expanded ? "chevronUp" : "chevronDown"} size={16}/>
                    </Pressable>
                </View>
                {editingOrder ? <>
                    {index > 0 ? <Button label="Ustaw jako następny" icon="check" variant="secondary" disabled={loading} onPress={() => storeOrder(moveRouteStopToEdge(stops, stop.id, "FIRST").map((entry) => entry.id))}/> : null}
                    {index < stops.length - 1 ? <Button label="Przenieś na koniec" icon="arrowRight" variant="secondary" disabled={loading} onPress={() => storeOrder(moveRouteStopToEdge(stops, stop.id, "LAST").map((entry) => entry.id))}/> : null}
                </> : null}
                {expanded ? <>
                    {pickupPoints.map((point) => <Button key={point.id} label={point.name ? `Dane punktu: ${point.name}` : "Godziny i dane punktu"} icon="mapPin" variant="secondary" onPress={() => router.push({pathname: "/pickup-point", params: {pickupPointId: point.id, ...(point.name ? {name: point.name} : {})}})}/>)}
                    {stop.parcels.map((parcel) => <View key={parcel.deliveryId} style={styles.parcel}>
                        <Text selectable style={styles.code}>{parcel.trackingNumber}</Text>
                        {parcel.recipient ? <Text style={styles.text}>{parcel.recipient}</Text> : null}
                        <Pill label={statusLabel(parcel.deliveryStatus)}/>
                        {parcel.customerReference ? <Text selectable style={styles.hint}>Referencja: {parcel.customerReference}</Text> : null}
                        {parcel.plannedAt ? <Text style={styles.hint}>Plan: {routePlannedTime(parcel.plannedAt) === null ? "Termin wymaga sprawdzenia" : new Date(routePlannedTime(parcel.plannedAt)!).toLocaleString("pl-PL")}</Text> : null}
                        {parcel.instructions ? <Text style={styles.text}>{parcel.instructions}</Text> : null}
                        {parcel.issue ? <Banner tone="warning" title="Dostawa wymaga sprawdzenia" description={parcel.issue}/> : null}
                        {parcel.telephoneNumber ? <Button label={`Zadzwoń: ${parcel.telephoneNumber}`} icon="phone" variant="secondary" onPress={() => { void call(parcel.telephoneNumber!); }}/> : null}
                        <AddressNoteLink address={parcel.destination} disabled={loading}/>
                        <Button label="Obsłuż dostawę" icon="package" variant="secondary" onPress={() => router.push({pathname: "/delivery", params: {deliveryId: parcel.deliveryId}})}/>
                    </View>)}
                </> : null}
            </Card>;
        }}/>
}

const styles = StyleSheet.create({
    content: {padding: spacing.lg, gap: spacing.md, width: "100%", maxWidth: 760, alignSelf: "center"},
    header: {gap: spacing.md, marginBottom: spacing.sm},
    hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19},
    text: {color: colors.text, fontSize: 14},
    address: {color: colors.text, fontSize: 20, lineHeight: 27, fontWeight: "600", letterSpacing: -0.4},
    code: {...typography.code, color: colors.text, fontSize: 15, fontWeight: "700"},
    pills: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    stopHeader: {flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm},
    previewStop: {gap: 4, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border},
    searchRow: {flexDirection: "row", alignItems: "center", gap: spacing.sm}, searchInput: {flex: 1},
    listLabel: {color: colors.text, fontSize: 13, fontWeight: "600"},
    stop: {gap: spacing.md}, nextStop: {borderColor: colors.primary, gap: spacing.md},
    stopIdentity: {flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.md}, stopText: {flex: 1, gap: 4},
    stopNumber: {width: 40, height: 40, borderRadius: radius.sm, backgroundColor: colors.surfaceRaised, justifyContent: "center", alignItems: "center"}, nextNumber: {backgroundColor: colors.accent},
    stopNumberText: {color: colors.text, fontSize: 14, fontWeight: "700", fontVariant: ["tabular-nums"]},
    warning: {color: colors.warningText, fontSize: 13}, actions: {flexDirection: "row", alignItems: "center", gap: spacing.md}, action: {flex: 1},
    expand: {flex: 1, minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6}, expandText: {color: colors.textSecondary, fontSize: 13, fontWeight: "600", flexShrink: 1},
    parcel: {borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.md, gap: spacing.md},
});
