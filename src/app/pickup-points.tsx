import * as Location from "expo-location";
import {router, useFocusEffect, useLocalSearchParams} from "expo-router";
import React, {useCallback, useMemo, useRef, useState} from "react";
import {ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ApiError, ManagerClient} from "../api/client";
import {useTerminal} from "../state/TerminalContext";
import {readJson, writeJson} from "../state/storage";
import {
    PICKUP_POINT_TYPE_LABELS,
    PickupPoint,
    pickupPointAddress,
    pickupPointId,
    pickupPointState,
    formatPointDistance,
    loadAllPickupPoints,
    nearbyPickupPoints,
    pointDistanceMeters,
    readFavoritePointIds,
    toggleFavoritePoint,
    pickupPointCacheKey,
    readPickupPointCache,
} from "../terminal/pickupPoints";
import {Banner, Button, Chip, Field, IconButton, Pill} from "../ui/components";
import {Icon} from "../ui/Icon";
import {colors, radius, spacing} from "../ui/theme";
import {isTransientSendError} from "../terminal/outbox";

const describeError = (error: Error) => (error instanceof ApiError && error.status === 403
    ? "Twoje konto nie ma uprawnień do odczytu punktów odbioru. Poproś administratora o dostęp."
    : error.message);

function PointRow({point, distance, favorite, favoritesReady, onFavorite}: {point: PickupPoint; distance: number | null; favorite: boolean; favoritesReady: boolean; onFavorite: () => void}) {
    const state = pickupPointState(point);
    return (
        <View style={styles.row}>
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${point.name}, ${pickupPointAddress(point)}`}
            onPress={() => router.push({pathname: "/pickup-point", params: {pickupPointId: pickupPointId(point), name: point.name}})}
            style={({pressed}) => [styles.pointLink, pressed && styles.pressed]}
        >
            <View style={styles.rowIcon}>
                <Icon name={point.type === "PARCEL_LOCKER" ? "package" : "mapPin"} size={22} color={colors.primary}/>
            </View>
            <View style={styles.rowText}>
                <Text style={styles.name} numberOfLines={1}>{point.name}</Text>
                <Text style={styles.address} numberOfLines={2}>{pickupPointAddress(point)}</Text>
                <View style={styles.rowPills}>
                    {distance !== null ? <Pill tone="info" label={formatPointDistance(distance)}/> : null}
                    <Pill label={PICKUP_POINT_TYPE_LABELS[point.type]}/>
                    <Pill tone={state.tone} dot label={state.label}/>
                </View>
            </View>
            <Icon name="chevronRight" size={20} color={colors.textMuted}/>
        </Pressable>
        <IconButton icon="star" tone={favorite ? "primary" : "neutral"} label={`${favorite ? "Usuń z ulubionych" : "Dodaj do ulubionych"}: ${point.name}`}
                    disabled={!favoritesReady} onPress={onFavorite}/>
        </View>
    );
}

export default function PickupPointsScreen() {
    const {client, user, serverUrl} = useTerminal();
    const params = useLocalSearchParams<{query?: string}>();
    const initialQuery = typeof params.query === "string" ? params.query : "";
    const favoriteKey = `terminal.favorite-points.${JSON.stringify([serverUrl, user?.userId.value])}`;
    return client && user ? <PickupPointsWorkspace key={JSON.stringify([serverUrl, user.userId.value, initialQuery])} client={client} initialQuery={initialQuery} favoriteKey={favoriteKey} cacheKey={pickupPointCacheKey(serverUrl, user.userId.value)}/>
        : <Banner tone="warning" title="Zaloguj się, aby wyświetlić punkty odbioru"/>;
}

function PickupPointsWorkspace({client, initialQuery, favoriteKey, cacheKey}: {client: ManagerClient; initialQuery: string; favoriteKey: string; cacheKey: string}) {
    const insets = useSafeAreaInsets();
    const [query, setQuery] = useState(initialQuery);
    const [submittedQuery, setSubmittedQuery] = useState(initialQuery);
    const [collectionOnly, setCollectionOnly] = useState(true);
    const [openOnly, setOpenOnly] = useState(false);
    const [favoritesOnly, setFavoritesOnly] = useState(false);
    const [favorites, setFavorites] = useState<string[]>([]);
    const favoritesRef = useRef<string[]>([]);
    const [favoritesReady, setFavoritesReady] = useState(false);
    const [favoriteError, setFavoriteError] = useState(false);
    const favoriteWrites = useRef(Promise.resolve());
    const favoriteVersion = useRef(0);
    const favoriteReadVersion = useRef(0);
    const [nearby, setNearby] = useState(false);
    const [position, setPosition] = useState<{latitude: number; longitude: number; accuracy: number | null; timestamp: number} | null>(null);
    const [locating, setLocating] = useState(false);
    const [locationError, setLocationError] = useState<string | null>(null);
    const [points, setPoints] = useState<PickupPoint[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [progress, setProgress] = useState({loaded: 0, total: 0});
    const [error, setError] = useState<string | null>(null);
    const [updatedAt, setUpdatedAt] = useState<string | null>(null);
    const [cached, setCached] = useState(false);
    const [cacheError, setCacheError] = useState(false);
    const cacheWrites = useRef(Promise.resolve());
    const generation = useRef(0);
    const focused = useRef(false);
    const locationGeneration = useRef(0);
    const locatingRef = useRef(false);

    const fetchPoints = useCallback(async () => {
        const current = ++generation.current;
        const active = () => focused.current && generation.current === current;
        setRefreshing(true); setError(null);
        setProgress({loaded: 0, total: 0});
        try {
            const loaded = await loadAllPickupPoints({pickupPoints: (term, only, page) => {
                if (!active()) { return Promise.reject(new Error("Odczyt przerwany")); }
                return client.pickupPoints(term, only, page);
            }}, submittedQuery, collectionOnly, (loaded, total) => { if (active()) { setProgress({loaded, total}); } });
            if (active()) {
                setPoints(loaded); setUpdatedAt(new Date().toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit"})); setCached(false);
                const snapshot = readPickupPointCache({query: submittedQuery, collectionOnly, savedAt: new Date().toISOString(), points: loaded});
                if (snapshot) {
                    cacheWrites.current = cacheWrites.current.then(() => writeJson(cacheKey, snapshot, true))
                        .then(() => { if (active()) { setCacheError(false); } }).catch(() => { if (active()) { setCacheError(true); } });
                }
            }
        } catch (exception) {
            if (active()) {
                if (isTransientSendError(exception)) {
                    await cacheWrites.current;
                    const snapshot = readPickupPointCache(await readJson<unknown>(cacheKey, null));
                    if (!active()) { return; }
                    if (snapshot && snapshot.query.trim().toLocaleLowerCase("pl-PL") === submittedQuery.trim().toLocaleLowerCase("pl-PL") && snapshot.collectionOnly === collectionOnly) {
                        setPoints(snapshot.points); setCached(true); setOpenOnly(false);
                        setUpdatedAt(new Date(snapshot.savedAt).toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit"}));
                        return;
                    }
                    setPoints([]); setUpdatedAt(null); setCached(false); setOpenOnly(false);
                }
                setError(describeError(exception as Error));
                if (exception instanceof ApiError && [401, 403, 404].includes(exception.status)) {
                    setPoints([]); setUpdatedAt(null); setCached(false);
                    cacheWrites.current = cacheWrites.current.then(() => writeJson(cacheKey, null));
                }
            }
        } finally {
            if (active()) { setLoading(false); setRefreshing(false); }
        }
    }, [client, submittedQuery, collectionOnly, cacheKey]);

    useFocusEffect(useCallback(() => {
        focused.current = true; void fetchPoints();
        setFavoritesReady(false);
        const current = ++favoriteReadVersion.current;
        void (async () => {
            await favoriteWrites.current;
            const saved = readFavoritePointIds(await readJson<unknown>(favoriteKey, []));
            if (focused.current && current === favoriteReadVersion.current) { favoritesRef.current = saved; setFavorites(saved); setFavoritesReady(true); }
        })();
        return () => { focused.current = false; generation.current++; favoriteReadVersion.current++; locationGeneration.current++; locatingRef.current = false; setLocating(false); };
    }, [fetchPoints, favoriteKey]));
    const saveFavorites = (ids: string[]) => {
        const current = ++favoriteVersion.current;
        favoriteWrites.current = favoriteWrites.current.then(() => writeJson(favoriteKey, ids, true))
            .then(() => { if (current === favoriteVersion.current) { setFavoriteError(false); } })
            .catch(() => { if (current === favoriteVersion.current) { setFavoriteError(true); } });
    };
    const toggleFavorite = (id: string) => {
        const next = toggleFavoritePoint(favoritesRef.current, id);
        favoritesRef.current = next; setFavorites(next); saveFavorites(next);
    };

    const search = () => {
        const nextQuery = query.trim();
        if (nextQuery === submittedQuery) { void fetchPoints(); }
        else { setLoading(true); setSubmittedQuery(nextQuery); }
    };

    const toggleCollection = () => {
        setLoading(true);
        setCollectionOnly((current) => !current);
    };

    const refresh = () => {
        void fetchPoints();
    };

    const locate = async () => {
        if (locatingRef.current) { return; }
        locatingRef.current = true;
        const current = ++locationGeneration.current;
        const active = () => focused.current && locationGeneration.current === current;
        setLocating(true); setLocationError(null);
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const permission = await Location.requestForegroundPermissionsAsync();
            if (!active()) { return; }
            if (!permission.granted) { throw new Error("Brak dostępu do lokalizacji. Możesz nadal wyszukiwać punkty po adresie."); }
            const reading = await Promise.race([
                Location.getCurrentPositionAsync({accuracy: Location.Accuracy.Balanced}),
                new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("Nie uzyskano pozycji w ciągu 30 sekund. Spróbuj ponownie na zewnątrz lub wyszukaj punkt po adresie.")), 30000); }),
            ]);
            if (!active()) { return; }
            if (pointDistanceMeters(reading.coords, reading.coords) === null) { throw new Error("Telefon zwrócił nieprawidłową pozycję."); }
            setPosition({...reading.coords, timestamp: reading.timestamp}); setNearby(true);
        } catch (exception) { if (active()) { setLocationError((exception as Error).message); } }
        finally {
            if (timer) { clearTimeout(timer); }
            if (active()) { locatingRef.current = false; setLocating(false); }
        }
    };
    const candidates = useMemo(() => favoritesOnly ? points.filter((point) => favorites.includes(pickupPointId(point))) : points, [points, favoritesOnly, favorites]);
    const sorted = useMemo(() => position ? nearbyPickupPoints(candidates, position, openOnly) : null, [candidates, position, openOnly]);
    const visible = useMemo<{point: PickupPoint; distanceMeters: number | null}[]>(() => nearby && sorted ? sorted.nearby : candidates
        .filter((point) => !openOnly || point.availability?.isOpenNow === true).map((point) => ({point, distanceMeters: null})), [nearby, sorted, candidates, openOnly]);

    return (
        <View style={styles.root}>
            <FlatList
                data={loading ? [] : visible}
                keyExtractor={(item) => pickupPointId(item.point)}
                renderItem={({item}) => <PointRow point={item.point} distance={item.distanceMeters} favorite={favorites.includes(pickupPointId(item.point))}
                    favoritesReady={favoritesReady} onFavorite={() => toggleFavorite(pickupPointId(item.point))}/>}
                contentContainerStyle={[styles.list, {paddingBottom: insets.bottom + spacing.lg}]}
                keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary}/>}
                ListHeaderComponent={<View>
                    <View style={styles.filters}>
                        <Field label="Szukaj punktu" hideLabel icon="search" placeholder="Miasto, kod pocztowy, ulica lub nazwa"
                               value={query} onChangeText={setQuery} onSubmitEditing={search} returnKeyType="search"/>
                        <View style={styles.chips}>
                            <Chip label="Tylko z odbiorem paczek" icon="check" selected={collectionOnly} onPress={toggleCollection}/>
                            <Chip label={cached ? "Otwarcie wymaga odczytu online" : "Teraz otwarte"} selected={openOnly} onPress={cached ? undefined : () => setOpenOnly((value) => !value)}/>
                            <Chip label={`Ulubione (${points.filter((point) => favorites.includes(pickupPointId(point))).length})`} icon="star" selected={favoritesOnly} onPress={() => setFavoritesOnly((value) => !value)}/>
                            {position ? <Chip label="Według odległości" selected={nearby} onPress={() => setNearby((value) => !value)}/> : null}
                        </View>
                        <Button label={position ? "Odśwież moją pozycję" : "Najbliżej mnie"} icon="navigate" variant="secondary" loading={locating} onPress={() => { void locate(); }}/>
                        {locating ? <Button label="Anuluj oczekiwanie" variant="ghost" onPress={() => { locationGeneration.current++; locatingRef.current = false; setLocating(false); }}/> : null}
                        {locationError ? <Banner tone="warning" title="Nie odczytano pozycji" description={locationError}/> : null}
                        {cached ? <Banner tone="warning" title={`Punkty offline — dane z ${updatedAt}`} description="Adresy i kontakty z zapisanej kopii. Aktualne godziny, dostępność i warunki obsługi wymagają połączenia."/> : null}
                        {cacheError ? <Banner tone="warning" title="Nie zapisano punktów offline" description="Lista jest dostępna w bieżącym widoku. Odśwież, aby ponowić zapis."/> : null}
                        {favoriteError ? <Banner tone="warning" title="Nie zapisano ulubionych na urządzeniu" description="Zmiana pozostaje w tym widoku. Ponów zapis, aby ją zachować."
                            action={{label: "Ponów zapis", onPress: () => saveFavorites(favoritesRef.current)}}/> : null}
                        {favoritesOnly ? <Text style={styles.more}>Ulubione w aktualnym wyszukiwaniu i wybranych filtrach. Zapisujemy identyfikatory na tym urządzeniu dla bieżącego operatora.</Text> : null}
                        {nearby && position ? <Text style={styles.more}>Odległość w linii prostej od pozycji z {new Date(position.timestamp).toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit"})}
                            {position.accuracy !== null ? ` (dokładność ok. ${Math.round(position.accuracy)} m)` : ""}. To jednorazowy odczyt; nie uruchamia trasy GPS.</Text> : null}
                        {nearby && sorted?.withoutCoordinates ? <Text style={styles.more}>{sorted.withoutCoordinates} punktów bez poprawnych współrzędnych pominięto w sortowaniu. Wyłącz filtr odległości, aby je zobaczyć.</Text> : null}
                        {updatedAt ? <Text style={styles.more}>Dane punktów z {updatedAt} · Wyniki: {visible.length}/{points.length}</Text> : null}
                        {refreshing ? <Text accessibilityLiveRegion="polite" style={styles.more}>Wczytywanie punktów: {progress.loaded}{progress.total ? `/${progress.total}` : ""}</Text> : null}
                    </View>
                    {error ? (
                        <View style={styles.banner}>
                            <Banner tone="danger" title="Nie udało się pobrać punktów odbioru" description={updatedAt ? `${error}. Pozostała lista z ${updatedAt}.` : error}
                                    action={{label: "Ponów", onPress: refresh}}/>
                        </View>
                    ) : null}
                </View>}
                ListEmptyComponent={loading ? <ActivityIndicator style={styles.loader} color={colors.primary}/>
                    : error ? undefined : <Text style={styles.empty}>
                        {nearby || openOnly || favoritesOnly ? "Brak punktów pasujących do filtrów. Wyłącz filtr lub zmień wyszukiwanie." : submittedQuery ? `Brak aktywnych punktów dla „${submittedQuery}”.` : "Brak aktywnych punktów odbioru."}
                    </Text>}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1, backgroundColor: colors.background},
    filters: {paddingTop: spacing.sm, paddingBottom: spacing.md, gap: spacing.sm},
    chips: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    banner: {paddingBottom: spacing.md},
    loader: {marginTop: spacing.xxl},
    list: {paddingHorizontal: spacing.lg, gap: spacing.sm},
    row: {
        flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md,
        borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
    },
    pointLink: {flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.md},
    pressed: {opacity: 0.85, transform: [{scale: 0.985}]},
    rowIcon: {
        width: 44, height: 44, borderRadius: radius.md, backgroundColor: colors.surfaceRaised,
        alignItems: "center", justifyContent: "center",
    },
    rowText: {flex: 1, gap: 4},
    name: {color: colors.text, fontSize: 16, fontWeight: "700"},
    address: {color: colors.textSecondary, fontSize: 14},
    rowPills: {flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: 2},
    more: {color: colors.textMuted, fontSize: 13, marginBottom: spacing.xs},
    empty: {color: colors.textMuted, fontSize: 14, textAlign: "center", marginTop: spacing.xl},
});
