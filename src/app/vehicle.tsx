import {useFocusEffect} from "expo-router";
import React, {useCallback, useEffect, useRef, useState} from "react";
import {ActivityIndicator, AppState, Linking, RefreshControl, ScrollView, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ApiError, ManagerClient} from "../api/client";
import {useTerminal} from "../state/TerminalContext";
import {useTracking} from "../state/TrackingContext";
import {
    AssignedVehicle,
    SupplierProfile,
    TRANSPORT_TYPE_LABELS,
    VEHICLE_TYPE_LABELS,
    expiryState,
    findAssignedVehicle,
    formatMaxLoad,
    label,
    vehicleMakeModel,
    vehicleReadinessAlerts,
    vehicleReadinessReport,
} from "../terminal/vehicle";
import {Banner, Button, Card, IconButton, Pill, SectionLabel} from "../ui/components";
import {Icon} from "../ui/Icon";
import {ReportButton} from "../ui/ReportButton";
import {colors, radius, spacing, typography} from "../ui/theme";

type Loaded = {profile: SupplierProfile; assigned: AssignedVehicle | null};

function Row({label: title, value}: {label: string; value?: string | null}) {
    if (!value) {
        return null;
    }
    return (
        <View style={styles.row}>
            <Text style={styles.rowLabel}>{title}</Text>
            <Text selectable style={styles.rowValue}>{value}</Text>
        </View>
    );
}

const formatTime = (iso: string) =>
    new Date(iso).toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit"});

export default function VehicleScreen() {
    const {client, user, serverUrl} = useTerminal();
    return client && user ? <VehicleWorkspace key={JSON.stringify([serverUrl, user.userId.value])} client={client}/>
        : <Banner tone="warning" title="Zaloguj się, aby wyświetlić pojazd"/>;
}

function VehicleWorkspace({client}: {client: ManagerClient}) {
    const insets = useSafeAreaInsets();
    const [data, setData] = useState<Loaded | null>(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [loadedAt, setLoadedAt] = useState<string | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);
    const generation = useRef(0);
    const focused = useRef(false);
    const {tracking, busy: trackingBusy, error: trackingError, start: startRoute, stop: stopRoute} = useTracking();

    const fetchVehicle = useCallback(async () => {
        const current = ++generation.current;
        const active = () => focused.current && generation.current === current;
        setRefreshing(true);
        setError(null);
        try {
            const {supplierCode} = await client.myConfiguration();
            if (!active()) { return; }
            const [profile, carriers] = await Promise.all([client.supplierProfile(supplierCode), client.carriers()]);
            if (!active()) { return; }
            setData({profile, assigned: findAssignedVehicle(carriers, profile.vehicleId)});
            setLoadedAt(new Date().toISOString());
        } catch (exception) {
            if (!active()) { return; }
            if (exception instanceof ApiError && [401, 403, 404].includes(exception.status)) { setData(null); setLoadedAt(null); }
            setError(exception instanceof ApiError && exception.status === 404
                ? "Nie odczytano przypisania konta do kuriera lub danych pojazdu."
                : (exception as Error).message);
        } finally { if (active()) { setLoading(false); setRefreshing(false); } }
    }, [client]);

    useFocusEffect(useCallback(() => {
        focused.current = true;
        void fetchVehicle();
        return () => { focused.current = false; generation.current++; };
    }, [fetchVehicle]));

    useEffect(() => {
        const subscription = AppState.addEventListener("change", (state) => { if (state === "active" && focused.current) { void fetchVehicle(); } });
        return () => subscription.remove();
    }, [fetchVehicle]);

    const refresh = () => {
        void fetchVehicle();
    };

    if (loading) {
        return <ActivityIndicator style={styles.loader} color={colors.primary}/>;
    }

    const profile = data?.profile;
    const assigned = data?.assigned;
    const vehicle = assigned?.vehicle;
    const carrier = assigned?.carrier;
    const license = profile?.driverLicense;
    const adr = profile?.dangerousGoodCertification;
    const area = profile?.deliveryArea;
    const licenseState = expiryState(license?.drivingLicenseExpiryDate);
    const adrState = adr ? (adr.valid ? expiryState(adr.expiryDate) : {tone: "danger" as const, label: "Nieważny"}) : null;
    const alerts = profile ? vehicleReadinessAlerts(profile, assigned || null) : [];

    return (
        <ScrollView
            style={styles.root}
            contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary}/>}
        >
            <Button label="Odśwież dane pojazdu" icon="refresh" variant="secondary" loading={refreshing} onPress={refresh}/>
            {error ? <Banner tone="danger" title="Nie udało się pobrać danych pojazdu" description={error}
                             action={{label: "Ponów", onPress: refresh}}/> : null}
            {loadedAt ? <Text style={styles.footnote}>Dane z {new Date(loadedAt).toLocaleString("pl-PL")}{error ? " — wymagają odświeżenia" : ""}</Text> : null}
            {profile ? <Card>
                <SectionLabel>{`Dane wymagające sprawdzenia (${alerts.length})`}</SectionLabel>
                {alerts.length ? alerts.map((alert) => <Banner key={alert.id} tone={alert.tone} title={alert.title} description={alert.description}/>)
                    : <Text style={styles.trackingHint}>Brak uwag do przypisania pojazdu i zapisanych terminów uprawnień.</Text>}
                <Text style={styles.trackingHint}>To dane z managera. Brak uwag nie potwierdza stanu technicznego auta ani uprawnień do konkretnego przewozu.</Text>
                <ReportButton title="Pojazd i uprawnienia" filename="manager-pojazd.txt" disabled={refreshing || Boolean(error) || !loadedAt}
                    message={vehicleReadinessReport(profile, assigned || null, loadedAt || "nie ustalono")}/>
            </Card> : null}
            {actionError ? <Banner tone="warning" title="Nie udało się otworzyć telefonu" description={actionError}/> : null}

            {profile ? (
                vehicle && carrier ? (
                    <Card style={styles.hero}>
                        <View style={styles.heroTop}>
                            <View style={styles.heroIcon}>
                                <Icon name="truck" size={26} color={colors.primaryText}/>
                            </View>
                            <View style={styles.heroText}>
                                <SectionLabel>Twój pojazd</SectionLabel>
                                <Text selectable style={styles.plate}>{vehicle.registrationNumber}</Text>
                                {vehicleMakeModel(vehicle) ? <Text style={styles.makeModel}>{vehicleMakeModel(vehicle)}</Text> : null}
                            </View>
                        </View>
                        <View style={styles.pills}>
                            {vehicle.vehicleType ? <Pill label={label(VEHICLE_TYPE_LABELS, vehicle.vehicleType) || ""}/> : null}
                            <Pill tone={vehicle.active ? "success" : "danger"} dot label={vehicle.active ? "Aktywny" : "Wycofany"}/>
                        </View>
                        <Row label="Ładowność" value={formatMaxLoad(vehicle.maxLoadKg)}/>
                        <Row label="Przyczepa / naczepa" value={vehicle.trailerRegistrationNumber}/>
                    </Card>
                ) : (
                    <Banner tone="warning" title="Brak przypisanego pojazdu"
                            description={profile.vehicleId
                                ? "Przypisany pojazd nie istnieje już u żadnego przewoźnika. Zgłoś to dyspozytorowi."
                                : "Dyspozytor nie przypisał Ci jeszcze pojazdu."}/>
                )
            ) : null}

            {profile || tracking ? (
                <Card>
                    <View style={styles.cardHeader}>
                        <View style={styles.cardHeaderText}>
                            <SectionLabel>Śledzenie trasy</SectionLabel>
                            <Text style={styles.title}>{tracking ? "Trasa w toku" : "Trasa nie jest śledzona"}</Text>
                        </View>
                        <Pill tone={tracking ? "success" : "neutral"} dot label={tracking ? "GPS aktywny" : "GPS wyłączony"}/>
                    </View>
                    {tracking ? (
                        <>
                            <Row label="Start" value={formatTime(tracking.startedAt)}/>
                            <Row label="Ostatnia wysyłka" value={tracking.lastSentAt ? formatTime(tracking.lastSentAt) : "Jeszcze nie wysłano"}/>
                            <Row label="Punkty do wysłania" value={String(tracking.buffer.length)}/>
                        </>
                    ) : (
                        <Text style={styles.trackingHint}>Po rozpoczęciu trasy dyspozytor widzi pozycję auta na mapie. Lokalizacja jest wysyłana tylko do jej zakończenia, gdy aplikacja jest otwarta.</Text>
                    )}
                    {trackingError ? <Text style={styles.warning}>{trackingError}</Text> : null}
                    <Button
                        label={tracking ? "Zakończ trasę" : "Rozpocznij trasę"}
                        icon={tracking ? "close" : "navigate"}
                        variant={tracking ? "danger" : "primary"}
                        loading={trackingBusy}
                        disabled={!tracking && (refreshing || Boolean(error) || !profile)}
                        onPress={() => (tracking ? stopRoute() : startRoute(profile?.vehicleId?.value ?? null))}
                    />
                </Card>
            ) : null}

            {carrier ? (
                <Card>
                    <View style={styles.cardHeader}>
                        <View style={styles.cardHeaderText}>
                            <SectionLabel>Przewoźnik</SectionLabel>
                            <Text style={styles.title}>{carrier.name}</Text>
                        </View>
                        {carrier.phone ? (
                            <IconButton icon="phone" label={`Zadzwoń do przewoźnika: ${carrier.phone}`} tone="success" size={42}
                                        onPress={() => {
                                            setActionError(null);
                                            void Linking.openURL(`tel:${carrier.phone}`).catch(() => setActionError("Wybierz numer przewoźnika ręcznie z jego karty."));
                                        }}/>
                        ) : null}
                    </View>
                    <Row label="Rodzaj transportu" value={label(TRANSPORT_TYPE_LABELS, carrier.defaultTransportType)}/>
                    <Row label="Telefon" value={carrier.phone}/>
                    <Row label="E-mail" value={carrier.email}/>
                    <Row label="NIP" value={carrier.taxId}/>
                    {!carrier.active ? <Text style={styles.warning}>Przewoźnik jest nieaktywny.</Text> : null}
                </Card>
            ) : null}

            {profile ? (
                <Card>
                    <SectionLabel>Uprawnienia kierowcy</SectionLabel>
                    <Row label="Prawo jazdy" value={license?.number || "Brak danych"}/>
                    {license?.number ? <Pill tone={licenseState.tone} dot label={licenseState.label}/> : null}
                    <View style={styles.spacer}/>
                    <Row label="Certyfikat ADR" value={adr?.certificateNumber || "Brak"}/>
                    {adrState ? <Pill tone={adrState.tone} dot label={adrState.label}/> : null}
                    <Row label="Wydany przez" value={adr?.authority}/>
                </Card>
            ) : null}

            {area && (area.areaName || area.city || area.postalCodes?.length) ? (
                <Card>
                    <SectionLabel>Obszar doręczeń</SectionLabel>
                    <Row label="Nazwa" value={area.areaName}/>
                    <Row label="Miasto" value={[area.city, area.district].filter(Boolean).join(", ")}/>
                    <Row label="Region" value={area.region}/>
                    {area.postalCodes?.length ? (
                        <View style={styles.codes}>
                            {area.postalCodes.map((code) => (
                                <Text key={code} style={styles.code}>{code}</Text>
                            ))}
                        </View>
                    ) : null}
                </Card>
            ) : null}

            {profile ? (
                <Text style={styles.footnote}>Zmiany pojazdu i uprawnień wprowadza dyspozytor w panelu managera.</Text>
            ) : null}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1, backgroundColor: colors.background},
    loader: {flex: 1, backgroundColor: colors.background},
    content: {padding: spacing.lg, gap: spacing.md},
    hero: {borderRadius: radius.xl, gap: spacing.sm},
    heroTop: {flexDirection: "row", alignItems: "center", gap: spacing.md},
    heroIcon: {
        width: 52, height: 52, borderRadius: radius.lg, backgroundColor: colors.primary,
        alignItems: "center", justifyContent: "center",
    },
    heroText: {flex: 1},
    plate: {color: colors.text, fontSize: 28, fontWeight: "800", letterSpacing: 1.5, ...typography.code},
    makeModel: {color: colors.textSecondary, fontSize: 15, fontWeight: "600"},
    pills: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    cardHeader: {flexDirection: "row", alignItems: "center", gap: spacing.md},
    cardHeaderText: {flex: 1},
    title: {color: colors.text, fontSize: 18, fontWeight: "800"},
    row: {flexDirection: "row", justifyContent: "space-between", gap: spacing.md, paddingVertical: 6},
    rowLabel: {color: colors.textMuted, fontSize: 14},
    rowValue: {color: colors.text, fontSize: 14, fontWeight: "600", flexShrink: 1, textAlign: "right"},
    warning: {color: colors.warningText, fontSize: 13, fontWeight: "600", marginTop: spacing.xs},
    spacer: {height: spacing.sm},
    codes: {flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs},
    code: {
        color: colors.textSecondary, fontSize: 13, paddingHorizontal: spacing.sm, paddingVertical: 3,
        borderRadius: radius.sm, backgroundColor: colors.surfaceRaised, ...typography.code,
    },
    trackingHint: {color: colors.textSecondary, fontSize: 14, lineHeight: 20},
    footnote: {color: colors.textMuted, fontSize: 13, textAlign: "center"},
});
