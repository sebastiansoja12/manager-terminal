import * as ExpoDevice from "expo-device";
import * as Location from "expo-location";
import {router, useFocusEffect} from "expo-router";
import React, {useCallback, useRef, useState} from "react";
import {Platform, ScrollView, StyleSheet, Text} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ApiError} from "../api/client";
import {APP_VERSION, useTerminal} from "../state/TerminalContext";
import {useTracking} from "../state/TrackingContext";
import {readJson, writeJson} from "../state/storage";
import {diagnosticReport, diagnosticServerUrl, diagnosticStorageCheck} from "../terminal/diagnostics";
import type {DiagnosticCheck} from "../terminal/diagnostics";
import {summarizeLocalWork} from "../terminal/day";
import {Banner, Button, Card, Pill, SectionLabel} from "../ui/components";
import {ReportButton} from "../ui/ReportButton";
import {colors, spacing} from "../ui/theme";

export default function DiagnosticsScreen() {
    const {serverUrl, user} = useTerminal();
    return <DiagnosticsWorkspace key={JSON.stringify([serverUrl, user?.userId.value])}/>;
}

function DiagnosticsWorkspace() {
    const insets = useSafeAreaInsets();
    const {client, serverUrl, user, device, pending, outbox, retrying, connection, operatorSessionExpiresAt, updateRequired, outboxPaused} = useTerminal();
    const {tracking, ready: trackingReady} = useTracking();
    const [checks, setChecks] = useState<DiagnosticCheck[]>([]);
    const [running, setRunning] = useState(false);
    const runningRef = useRef(false);
    const focused = useRef(false);
    const generation = useRef(0);
    const local = summarizeLocalWork(pending, outbox, retrying);
    const system = [ExpoDevice.osName || Platform.OS, ExpoDevice.osVersion].filter(Boolean).join(" ");
    const model = [ExpoDevice.manufacturer, ExpoDevice.modelName].filter(Boolean).join(" ") || "Brak danych";
    useFocusEffect(useCallback(() => {
        focused.current = true;
        return () => { focused.current = false; generation.current++; runningRef.current = false; setRunning(false); };
    }, []));
    const run = async () => {
        if (runningRef.current) { return; }
        runningRef.current = true; setRunning(true); setChecks([]);
        const current = ++generation.current;
        const runCheck = async (name: string, action: () => Promise<string>): Promise<DiagnosticCheck> => {
            const started = Date.now();
            try { return {name, state: "ok", detail: await action(), durationMs: Date.now() - started, checkedAt: new Date().toISOString()}; }
            catch (exception) {
                return {name, state: "error", detail: exception instanceof ApiError ? `HTTP ${exception.status || "brak sieci lub timeout"}` : (exception as Error).message,
                    durationMs: Date.now() - started, checkedAt: new Date().toISOString()};
            }
        };
        const results = await Promise.all([
            runCheck("Sesja API", async () => {
                if (!client || !user) { throw new Error("Brak zalogowanego operatora"); }
                const currentUser = await client.me();
                if (String(currentUser.userId.value) !== String(user.userId.value)) { throw new Error("Sesja API należy do innego operatora — zaloguj się ponownie"); }
                return "Serwer potwierdził bieżącą sesję operatora";
            }),
            runCheck("Pamięć lokalna", async () => {
                await diagnosticStorageCheck({write: writeJson, read: readJson}, `terminal.diagnostic.${Date.now()}.${Math.random().toString(36).slice(2)}`);
                return "Zapis, odczyt i usunięcie wartości kontrolnej działają";
            }),
            runCheck("Uprawnienie lokalizacji", async () => {
                const permission = await Location.getForegroundPermissionsAsync();
                if (!permission.granted) { throw new Error("Brak uprawnienia do lokalizacji podczas używania aplikacji"); }
                return "Uprawnienie przyznane; nie pobierano pozycji GPS";
            }),
        ]);
        if (focused.current && generation.current === current) { setChecks(results); runningRef.current = false; setRunning(false); }
    };
    const report = diagnosticReport({appVersion: APP_VERSION, platform: Platform.OS, system, model, serverUrl,
        deviceId: device?.deviceId || null, departmentCode: device?.departmentCode || null, sessionExpiresAt: operatorSessionExpiresAt,
        updateRequired, outboxPaused, pendingCount: local.pendingCount, queuedCount: local.queuedCount, blockedBatches: local.blockedBatches,
        gpsBuffered: tracking?.buffer.length || 0, checks});
    return <ScrollView contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}>
        <Card>
            <SectionLabel>Stan terminala</SectionLabel>
            <Text selectable style={styles.text}>Wersja: {APP_VERSION} · {system}</Text>
            <Text selectable style={styles.hint}>{model}</Text>
            <Text selectable style={styles.hint}>{diagnosticServerUrl(serverUrl)}</Text>
            <Pill label={connection === "online" ? "Ostatnia wysyłka: połączono" : connection === "offline" ? "Ostatnia wysyłka: brak połączenia" : "Stan połączenia nieznany"}
                  tone={connection === "offline" ? "warning" : "neutral"}/>
            <Text style={styles.hint}>Stan ostatniej wysyłki może być nieaktualny. Sprawdź sesję API przyciskiem poniżej.</Text>
            {updateRequired ? <Banner tone="warning" title="Manager wymaga aktualizacji aplikacji"/> : null}
        </Card>
        <Card>
            <SectionLabel>Dane oczekujące na urządzeniu</SectionLabel>
            <Text style={styles.text}>Skany: {local.pendingCount} · Kolejka: {local.queuedCount} kodów · Zablokowane wysyłki: {local.blockedBatches}</Text>
            <Text style={styles.hint}>Automatyczne ponawianie kolejki: {outboxPaused ? "wstrzymane" : "włączone"}</Text>
            <Text style={styles.hint}>{trackingReady ? `GPS: ${tracking ? "trasa aktywna" : "brak trasy"}, pozycje w buforze: ${tracking?.buffer.length || 0}` : "Odczytywanie stanu GPS…"}</Text>
            <Button label="Otwórz historię i kolejkę" icon="history" variant="secondary" onPress={() => router.push("/history")}/>
        </Card>
        <Button label="Uruchom diagnostykę" icon="refresh" loading={running} onPress={() => { void run(); }}/>
        <Text style={styles.hint}>Sprawdzenie odczytuje sesję, testuje lokalną pamięć i odczytuje obecne uprawnienie lokalizacji. Nie wysyła skanów ani nie uruchamia trasy.</Text>
        {checks.map((check) => <Card key={check.name}>
            <SectionLabel>{check.name}</SectionLabel><Pill tone={check.state === "ok" ? "success" : "warning"} label={check.state === "ok" ? "OK" : "Wymaga uwagi"}/>
            <Text style={styles.text}>{check.detail}</Text>
            <Text style={styles.hint}>{check.durationMs} ms · {new Date(check.checkedAt).toLocaleTimeString("pl-PL")}</Text>
        </Card>)}
        <ReportButton title="Diagnostyka Manager Terminal" message={report} filename="manager-diagnostyka.txt" disabled={running || !trackingReady}/>
        <Text style={styles.hint}>Raport zawiera wersję, identyfikator urządzenia, liczniki i wyniki testów. Nie zawiera danych uwierzytelniających, podpisów ani listy paczek.</Text>
    </ScrollView>;
}
const styles = StyleSheet.create({content: {padding: spacing.lg, gap: spacing.md}, text: {color: colors.text, fontSize: 14}, hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19}});
