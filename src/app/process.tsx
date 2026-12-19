import {router, Stack, useFocusEffect, useLocalSearchParams} from "expo-router";
import React, {useCallback, useRef, useState} from "react";
import {ActivityIndicator, AppState, ScrollView, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ApiError, ManagerClient} from "../api/client";
import {useTerminal} from "../state/TerminalContext";
import {filterProcessParcels, ProcessParcel, ProcessSummary, outcomeTone, processResultReport, summarizeProcess} from "../terminal/processes";
import type {ProcessParcelFilter} from "../terminal/processes";
import {formatDateTime} from "../terminal/shipmentLookup";
import {Banner, Button, Card, Chip, Field, Pill, SectionLabel} from "../ui/components";
import {ReportButton} from "../ui/ReportButton";
import {Icon} from "../ui/Icon";
import {colors, modeMeta, radius, spacing, typography} from "../ui/theme";

const OUTCOME_DESCRIPTIONS = {
    SUCCESS: "Wszystko zostało zarejestrowane.",
    PARTIAL: "Część paczek się nie udała — sprawdź szczegóły poniżej.",
    FAILED: "Operacja się nie udała.",
    PENDING: "System jeszcze przetwarza tę operację.",
} as const;

const openParcel = (trackingNumber: string) => router.push({pathname: "/shipment-lookup", params: {code: trackingNumber}});

function ParcelRow({parcel}: {parcel: ProcessParcel}) {
    const icon = parcel.success === true ? "check" : parcel.success === false ? "alert" : "clock";
    const color = parcel.success === true ? colors.successText : parcel.success === false ? colors.dangerText : colors.textMuted;
    return (
        <View style={styles.parcel}>
            <View style={styles.parcelHeader}>
                <Icon name={icon} size={18} color={color}/>
                <Text selectable style={styles.code}>{parcel.trackingNumber || "Bez numeru"}</Text>
            </View>
            {parcel.message ? <Text style={[styles.message, parcel.success === false && styles.messageFailed]}>{parcel.message}</Text> : null}
            {parcel.newTrackingNumber ? (
                <View style={styles.newNumber}>
                    <Text style={styles.newNumberLabel}>Nowy numer przesyłki</Text>
                    <Text selectable style={styles.newNumberValue}>{parcel.newTrackingNumber}</Text>
                </View>
            ) : null}
            <View style={styles.actions}>
                {parcel.trackingNumber ? (
                    <Button label="Pokaż paczkę" icon="search" variant="secondary" onPress={() => openParcel(parcel.trackingNumber)}
                            style={styles.action}/>
                ) : null}
                {parcel.newTrackingNumber ? (
                    <Button label="Pokaż nową" icon="package" variant="secondary"
                            onPress={() => openParcel(parcel.newTrackingNumber as string)} style={styles.action}/>
                ) : null}
            </View>
        </View>
    );
}

export default function ProcessScreen() {
    const {client, user, serverUrl} = useTerminal();
    const {processId} = useLocalSearchParams<{processId: string}>();
    return client && user && processId ? <ProcessWorkspace key={JSON.stringify([serverUrl, user.userId.value, processId])} client={client} processId={processId}/>
        : <Banner tone="warning" title="Zaloguj się i wybierz proces"/>;
}
function ProcessWorkspace({client, processId}: {client: ManagerClient; processId: string}) {
    const insets = useSafeAreaInsets();
    const [process, setProcess] = useState<ProcessSummary | null>(null);
    const processRef = useRef<ProcessSummary | null>(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [query, setQuery] = useState("");
    const [filter, setFilter] = useState<ProcessParcelFilter>("ALL");
    const focused = useRef(false);
    const generation = useRef(0);
    const refreshingRef = useRef(false);

    const fetchProcess = useCallback(async () => {
        if (refreshingRef.current) { return; }
        refreshingRef.current = true;
        const current = ++generation.current;
        const active = () => focused.current && generation.current === current;
        setRefreshing(true);
        try {
            const loaded = summarizeProcess(await client.process(processId));
            if (active()) { processRef.current = loaded; setProcess(loaded); setError(null); }
        } catch (exception) {
            if (active()) {
                setError(exception instanceof ApiError && exception.status === 404 ? "Nie znaleziono tej operacji." : (exception as Error).message);
                if (exception instanceof ApiError && [401, 403, 404].includes(exception.status)) { processRef.current = null; setProcess(null); }
            }
        } finally { if (active()) { refreshingRef.current = false; setRefreshing(false); setLoading(false); } }
    }, [client, processId]);

    useFocusEffect(useCallback(() => {
        focused.current = true; void fetchProcess();
        let foreground = AppState.currentState === "active";
        const refreshPending = () => { if (foreground && processRef.current?.outcome === "PENDING") { void fetchProcess(); } };
        const timer = setInterval(refreshPending, 10000);
        const subscription = AppState.addEventListener("change", (state) => { foreground = state === "active"; refreshPending(); });
        return () => { focused.current = false; generation.current++; refreshingRef.current = false; clearInterval(timer); subscription.remove(); };
    }, [fetchProcess]));

    const retry = () => {
        void fetchProcess();
    };

    if (loading) {
        return <ActivityIndicator style={styles.loader} color={colors.primary}/>;
    }

    if (!process) {
        return (
            <View style={styles.content}>
                <Stack.Screen options={{title: "Operacja"}}/>
                <Banner tone="danger" title="Nie udało się pobrać operacji" description={error} action={{label: "Ponów", onPress: retry}}/>
            </View>
        );
    }

    const meta = process.mode ? modeMeta(process.mode) : null;
    const tone = outcomeTone(process.outcome);
    const succeeded = process.parcels.filter((parcel) => parcel.success === true).length;
    const visible = filterProcessParcels(process.parcels, query, filter);

    return (
        <ScrollView style={styles.root} contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
            <Stack.Screen options={{title: meta?.label || "Operacja"}}/>
            <Button label="Odśwież wynik procesu" icon="refresh" variant="secondary" loading={refreshing} onPress={retry}/>
            {error ? <Banner tone="warning" title="Nie odświeżono wyniku" description={`${error}. Pokazujemy ostatnio odczytany wynik.`}/> : null}

            <Card>
                <View style={styles.header}>
                    <View style={styles.headerIcon}>
                        <Icon name={meta?.icon || "list"} size={26} color={meta?.color || colors.textMuted}/>
                    </View>
                    <View style={styles.headerText}>
                        <Text style={styles.title}>{process.title}</Text>
                        {process.createdAt ? <Text style={styles.time}>{formatDateTime(process.createdAt)}</Text> : null}
                    </View>
                </View>
                {process.subtitle ? <Text style={styles.subtitle}>{process.subtitle}</Text> : null}
            </Card>

            <Banner
                tone={tone}
                title={process.outcomeLabel}
                description={process.problem || OUTCOME_DESCRIPTIONS[process.outcome]}
            />
            {process.outcome === "PENDING" ? <Text style={styles.empty}>Wynik odświeża się co 10 sekund, gdy oglądasz ten ekran w aktywnej aplikacji.</Text> : null}
            {process.palletCode ? <Button label="Sprawdź paletę tego procesu" icon="pallet" variant="secondary"
                onPress={() => router.push({pathname: "/pallet-lookup", params: {code: process.palletCode!}})}/> : null}
            <Field label="Szukaj w wyniku" icon="search" placeholder="Numer paczki, nowy numer lub komunikat" value={query} onChangeText={setQuery}/>
            <View style={styles.filters}>
                {([{value: "ALL", label: "Wszystkie"}, {value: "FAILED", label: "Błędy"}, {value: "SUCCESS", label: "Udane"}, {value: "PENDING", label: "Bez potwierdzenia"}] as const)
                    .map((entry) => <Chip key={entry.value} label={entry.label} selected={filter === entry.value} onPress={() => setFilter(entry.value)}/>)}
            </View>
            <ReportButton title="Wynik procesu" filename="manager-wynik-procesu.txt" disabled={refreshing || Boolean(error)} message={processResultReport(process, visible)}/>

            {process.parcels.length ? (
                <Card>
                    <SectionLabel right={<Pill label={`${succeeded}/${process.parcels.length} udanych`}/>}>
                        {`Paczki (${visible.length}/${process.parcels.length})`}
                    </SectionLabel>
                    {visible.map((parcel, index) => (
                        <View key={`${parcel.trackingNumber}-${index}`} style={index ? styles.separated : undefined}>
                            <ParcelRow parcel={parcel}/>
                        </View>
                    ))}
                    {!visible.length ? <Text style={styles.empty}>Brak pozycji pasujących do filtra i wyszukiwania.</Text> : null}
                </Card>
            ) : (
                <Text style={styles.empty}>Ta operacja nie dotyczyła konkretnych paczek.</Text>
            )}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1, backgroundColor: colors.background},
    loader: {flex: 1, backgroundColor: colors.background},
    content: {padding: spacing.lg, gap: spacing.md},
    filters: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    header: {flexDirection: "row", alignItems: "center", gap: spacing.md},
    headerIcon: {
        width: 52, height: 52, borderRadius: radius.lg, backgroundColor: colors.surfaceRaised,
        alignItems: "center", justifyContent: "center",
    },
    headerText: {flex: 1, gap: 2},
    title: {color: colors.text, fontSize: 18, fontWeight: "800"},
    time: {color: colors.textMuted, fontSize: 13},
    subtitle: {color: colors.textSecondary, fontSize: 14, marginTop: spacing.sm},
    parcel: {gap: spacing.xs, paddingVertical: spacing.sm},
    separated: {borderTopWidth: 1, borderTopColor: colors.border},
    parcelHeader: {flexDirection: "row", alignItems: "center", gap: spacing.sm},
    code: {color: colors.text, fontSize: 16, fontWeight: "800", ...typography.code},
    message: {color: colors.textSecondary, fontSize: 14},
    messageFailed: {color: colors.dangerText},
    newNumber: {
        marginTop: spacing.xs, padding: spacing.sm, borderRadius: radius.md,
        backgroundColor: colors.infoSurface, gap: 2,
    },
    newNumberLabel: {color: colors.infoText, fontSize: 12, fontWeight: "700"},
    newNumberValue: {color: colors.text, fontSize: 16, fontWeight: "800", ...typography.code},
    actions: {flexDirection: "row", gap: spacing.sm, marginTop: spacing.xs},
    action: {flex: 1},
    empty: {color: colors.textMuted, fontSize: 14, textAlign: "center"},
});
