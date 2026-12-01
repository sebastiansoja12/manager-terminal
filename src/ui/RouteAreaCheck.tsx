import {router, useFocusEffect} from "expo-router";
import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {AppState, StyleSheet, Text, View} from "react-native";
import {ManagerClient} from "../api/client";
import {checkRoutePostalCodes, loadOwnPostalArea, routeAddress} from "../terminal/route";
import type {CourierPostalArea, RouteParcel, RoutePostalMatch} from "../terminal/route";
import {formatDateTime} from "../terminal/shipmentLookup";
import {Banner, Button, Chip, Disclosure, Pill} from "./components";
import {colors, spacing, typography} from "./theme";

const labels: Record<RoutePostalMatch, string> = {MATCH: "Kod na liście rejonu", OUTSIDE_LIST: "Kod spoza listy", NO_POSTAL_CODE: "Brak kodu pocztowego", NO_AREA: "Brak listy rejonu"};
export function RouteAreaCheck({client, parcels, sourceReadAt, cached, disabled}: {
    client: ManagerClient; parcels: RouteParcel[]; sourceReadAt: string | null; cached: boolean; disabled: boolean;
}) {
    const [area, setArea] = useState<CourierPostalArea | null>(null);
    const [loadedAt, setLoadedAt] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState<"ATTENTION" | "ALL">("ATTENTION");
    const [limit, setLimit] = useState(10);
    const focused = useRef(false);
    const generation = useRef(0);
    const invalidate = useCallback(() => { generation.current++; setArea(null); setLoadedAt(null); setLoading(false); setError(null); }, []);
    useFocusEffect(useCallback(() => {
        focused.current = true; invalidate();
        return () => { focused.current = false; generation.current++; };
    }, [invalidate]));
    useEffect(() => {
        const listener = AppState.addEventListener("change", (state) => { if (state !== "active" && focused.current) { invalidate(); } });
        return () => listener.remove();
    }, [invalidate]);
    const load = async () => {
        if (loading || disabled) { return; }
        const current = ++generation.current;
        const active = () => focused.current && generation.current === current;
        setLoading(true); setError(null); setArea(null); setLoadedAt(null);
        try {
            const result = await loadOwnPostalArea(client, () => { if (!active()) { throw new Error("Kontrola została przerwana."); } });
            if (active()) { setArea(result); setLoadedAt(new Date().toISOString()); setLimit(10); }
        } catch (exception) { if (active()) { setError((exception as Error).message); } }
        finally { if (active()) { setLoading(false); } }
    };
    const checks = useMemo(() => checkRoutePostalCodes(parcels, area), [parcels, area]);
    const hasCodes = Boolean(area?.postalCodes.length);
    const attention = checks.filter((check) => check.match !== "MATCH");
    const visible = filter === "ALL" ? checks : attention;
    return <View style={styles.group}>
        <Text style={styles.hint}>Porównaj kody wszystkich paczek z trasy z listą przypisaną do Ciebie. Wynik nie zmienia przypisania dostaw.</Text>
        <Button label={loadedAt ? "Odśwież rejon i sprawdź" : "Pobierz rejon i sprawdź"} variant="secondary" icon="mapPin" loading={loading} disabled={disabled} onPress={() => { void load(); }}/>
        {error ? <Banner tone="warning" title="Nie sprawdzono rejonu" description={error}/> : null}
        {loadedAt ? <>
            <Text style={styles.title}>{area?.name || "Rejon kuriera"}</Text>
            {area?.city || area?.country ? <Text style={styles.hint}>{[area.city, area.country].filter(Boolean).join(" · ")}</Text> : null}
            <Text style={styles.hint}>Rejon odczytany: {formatDateTime(loadedAt)}. Trasa: {formatDateTime(sourceReadAt)}{cached ? " — kopia offline" : ""}.</Text>
            {!hasCodes ? <Banner tone="info" title="Brak przypisanej listy kodów" description="Nie można ustalić zgodności. Sprawdź konfigurację rejonu z dyspozytorem."/> : <>
                <View style={styles.wrap}><Pill tone="success" label={`Na liście: ${checks.length - attention.length}`}/><Pill tone={attention.length ? "warning" : "neutral"} label={`Do sprawdzenia: ${attention.length}`}/></View>
                <Text style={styles.hint}>Porównanie wymaga identycznego zapisu kodu. Kod spoza listy wymaga sprawdzenia, także pod kątem kraju i danych rejonu; nie potwierdza błędnego przydziału.</Text>
                <View style={styles.wrap}><Chip label="Do sprawdzenia" selected={filter === "ATTENTION"} onPress={() => { setFilter("ATTENTION"); setLimit(10); }}/><Chip label="Cała trasa" selected={filter === "ALL"} onPress={() => { setFilter("ALL"); setLimit(10); }}/></View>
                {visible.slice(0, limit).map(({parcel, match}) => <View key={parcel.deliveryId} style={styles.result}>
                    <Text selectable style={styles.code}>{parcel.trackingNumber}</Text>
                    <Pill tone={match === "MATCH" ? "success" : "warning"} label={labels[match]}/>
                    <Text selectable style={styles.hint}>{routeAddress(parcel.destination) || "Nie odczytano adresu"}</Text>
                    <Button label="Sprawdź dostawę" variant="secondary" disabled={disabled} onPress={() => router.push({pathname: "/delivery", params: {deliveryId: parcel.deliveryId}})}/>
                </View>)}
                {!visible.length ? <Text style={styles.hint}>{checks.length ? "Wszystkie kody z trasy są na liście rejonu." : "Trasa nie zawiera paczek do porównania."}</Text> : null}
                {limit < visible.length ? <Button label={`Pokaż kolejne (${visible.length - limit})`} variant="ghost" onPress={() => setLimit((current) => current + 10)}/> : null}
                <Disclosure title={`Kody rejonu (${area!.postalCodes.length})`}><Text selectable style={styles.hint}>{area!.postalCodes.join(", ")}</Text></Disclosure>
            </>}
        </> : null}
    </View>;
}
const styles = StyleSheet.create({group: {gap: spacing.md}, wrap: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm}, result: {gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.md}, title: {color: colors.text, fontWeight: "600", fontSize: 16}, hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19}, code: {...typography.code, color: colors.text, fontWeight: "700"}});
