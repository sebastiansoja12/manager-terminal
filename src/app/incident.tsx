import {router, useFocusEffect, useLocalSearchParams, usePreventRemove} from "expo-router";
import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {ActivityIndicator, Alert, AppState, Platform, ScrollView, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ManagerClient} from "../api/client";
import {useTerminal} from "../state/TerminalContext";
import {readJson, writeJson} from "../state/storage";
import {decideAssignedIncident, readIncidentCommentDraft, incidentResolutionNeedsNote, TERMINAL_INCIDENT_RESOLUTIONS, INCIDENT_RESOLUTIONS, commentAssignedIncident, emptyIncidentCommentDraft, INCIDENT_CATEGORIES, INCIDENT_ENTRY_LABELS, INCIDENT_SEVERITIES, INCIDENT_STATUSES, incidentCommentDraftIsEmpty, incidentCommentDraftKey, incidentHistoryReport, incidentIdFromParam, incidentLastActivity, incidentTimeline, incidentTrackingNumber, loadAssignedIncident, MAX_INCIDENT_TEXT, restoreIncidentCommentDraft, sendIncidentCommentDraft} from "../terminal/incidents";
import type {Incident, IncidentCommentDraft, IncidentDraftAction} from "../terminal/incidents";
import {formatDateTime} from "../terminal/shipmentLookup";
import {ReportButton} from "../ui/ReportButton";
import {IncidentResolutionDetails} from "../ui/IncidentResolutionDetails";
import {Banner, Button, Card, Chip, Disclosure, Field, Pill, SectionLabel} from "../ui/components";
import {colors, spacing, typography} from "../ui/theme";

export default function IncidentScreen() {
    const {client, user, serverUrl} = useTerminal();
    const {incidentId: incomingId} = useLocalSearchParams<{incidentId?: string}>();
    const incidentId = incidentIdFromParam(incomingId);
    const draftKey = incidentCommentDraftKey(serverUrl, user?.userId.value || "", incidentId || "");
    return client && user && incidentId ? <IncidentWorkspace key={draftKey} client={client} userId={String(user.userId.value)} incidentId={incidentId} draftKey={draftKey}/>
        : <Banner tone="warning" title="Zaloguj się i wybierz przypisane zgłoszenie"/>;
}

function IncidentWorkspace({client, userId, incidentId, draftKey}: {client: ManagerClient; userId: string; incidentId: string; draftKey: string}) {
    const insets = useSafeAreaInsets();
    const [incident, setIncident] = useState<Incident | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [loadedAt, setLoadedAt] = useState<string | null>(null);
    const [draft, setDraft] = useState<IncidentCommentDraft>(emptyIncidentCommentDraft);
    const draftRef = useRef(draft);
    const {text: comment, reviewRequired: needsReview} = draft;
    const [draftReady, setDraftReady] = useState(false);
    const draftReadyRef = useRef(false);
    const [draftPending, setDraftPending] = useState(false);
    const [draftError, setDraftError] = useState(false);
    const [draftReadError, setDraftReadError] = useState<string | null>(null);
    const draftWriteError = useRef(false);
    const draftWrites = useRef(Promise.resolve());
    const draftVersion = useRef(0);
    const draftReadVersion = useRef(0);
    const [allowLeave, setAllowLeave] = useState(false);
    const [saving, setSaving] = useState(false);
    const [opening, setOpening] = useState(false);
    const [feedback, setFeedback] = useState<{success: boolean; title: string; description?: string} | null>(null);
    const [entryLimit, setEntryLimit] = useState(10);
    const focused = useRef(false);
    const generation = useRef(0);
    const savingRef = useRef(false);
    const entries = useMemo(() => incident ? incidentTimeline(incident) : [], [incident]);

    const storeDraft = useCallback((next: IncidentCommentDraft): Promise<void> => {
        const snapshot = {...readIncidentCommentDraft(next), updatedAt: new Date().toISOString()};
        draftRef.current = snapshot; setDraft(snapshot); setDraftPending(true);
        const version = ++draftVersion.current;
        const operation = draftWrites.current.then(() => writeJson(draftKey, incidentCommentDraftIsEmpty(snapshot) ? null : snapshot, true));
        draftWrites.current = operation.then(() => {
            if (version === draftVersion.current) { draftWriteError.current = false; setDraftError(false); setDraftPending(false); }
        }).catch(() => {
            if (version === draftVersion.current) { draftWriteError.current = true; setDraftError(true); setDraftPending(false); }
        });
        return operation;
    }, [draftKey]);

    const restoreDraft = useCallback(async () => {
        const current = ++draftReadVersion.current;
        const version = draftVersion.current;
        draftReadyRef.current = false; setDraftReady(false); setDraftReadError(null);
        try {
            await draftWrites.current;
            const restored = restoreIncidentCommentDraft(await readJson<unknown>(draftKey, null, true), draftWriteError.current ? draftRef.current : undefined);
            if (focused.current && draftReadVersion.current === current && version === draftVersion.current) {
                draftRef.current = restored; setDraft(restored); draftReadyRef.current = true; setDraftReady(true);
            }
        } catch (exception) {
            if (focused.current && draftReadVersion.current === current) { setDraftReadError((exception as Error).message); }
        }
    }, [draftKey]);

    usePreventRemove(!allowLeave && (saving || draftPending || draftError), ({repeat}) => {
        if (savingRef.current || draftPending) {
            const message = "Trwa zapisywanie zgłoszenia. Zaczekaj na wynik zapisu na urządzeniu lub w systemie.";
            if (Platform.OS === "web") { window.alert(message); } else { Alert.alert("Zapis w toku", message); }
            return;
        }
        const leave = () => { setAllowLeave(true); repeat(); };
        const message = "Nie zapisano aktualnej wersji na urządzeniu. Po wyjściu może wrócić poprzednia wersja. Wyjść mimo to?";
        if (Platform.OS === "web") { if (window.confirm(message)) { leave(); } }
        else { Alert.alert("Opuścić formularz?", message, [{text: "Zostań", style: "cancel"}, {text: "Opuść", style: "destructive", onPress: leave}]); }
    });

    const load = useCallback(async (reviewed = false) => {
        if (savingRef.current) { return; }
        const current = ++generation.current;
        setLoading(true); setError(null); setOpening(false);
        try {
            const record = await loadAssignedIncident(client, incidentId, userId);
            if (focused.current && generation.current === current) {
                setIncident(record); setLoadedAt(new Date().toISOString()); setEntryLimit(10);
                if (reviewed && draftReadyRef.current) { void storeDraft({...draftRef.current, reviewRequired: false}).catch(() => undefined); }
            }
        } catch (exception) {
            if (focused.current && generation.current === current) { setIncident(null); setLoadedAt(null); setError((exception as Error).message); }
        } finally { if (focused.current && generation.current === current) { setLoading(false); } }
    }, [client, incidentId, userId, storeDraft]);

    useFocusEffect(useCallback(() => {
        focused.current = true; void restoreDraft(); void load();
        return () => { focused.current = false; generation.current++; draftReadVersion.current++; setOpening(false); };
    }, [load, restoreDraft]));

    useEffect(() => {
        const subscription = AppState.addEventListener("change", (state) => {
            if (state === "active" && focused.current) { void load(); }
        });
        return () => subscription.remove();
    }, [load]);

    const action = draft.action;
    const statusMatches = Boolean(incident && (action?.kind === "REOPEN" ? incident.status === "RESOLVED" : incident.status !== "RESOLVED"));
    const noteRequired = action?.kind !== "RESOLVE" || incidentResolutionNeedsNote(action.resolution);
    const editorLocked = saving || needsReview || !draftReady || draftPending;
    const canSave = statusMatches && (!noteRequired || Boolean(comment.trim())) && !loading && !error && draftReady && !needsReview && !draftError && !draftPending;

    const save = async (snapshot: IncidentCommentDraft, version: number) => {
        if (!canSave || savingRef.current || version !== draftVersion.current || !focused.current) { return; }
        const current = generation.current;
        savingRef.current = true; setSaving(true); setFeedback(null);
        let acknowledged = false;
        let checkpointSaved = false;
        try {
            const result = await sendIncidentCommentDraft(snapshot, {
                persist: async (next) => { await storeDraft(next); if (next.reviewRequired) { checkpointSaved = true; } },
                send: async (text, decision) => {
                    const requireCurrent = () => {
                        if (!focused.current || generation.current !== current || AppState.currentState !== "active") { throw new Error("Karta zgłoszenia została zamknięta lub zmieniona. Nie rozpoczęto zapisu."); }
                    };
                    requireCurrent();
                    if (decision) { await decideAssignedIncident(client, incidentId, userId, decision, text, requireCurrent); }
                    else { await commentAssignedIncident(client, incidentId, userId, text, requireCurrent); }
                },
            });
            acknowledged = true;
            setFeedback({success: true, title: snapshot.action?.kind === "RESOLVE" ? "Zgłoszenie rozwiązane" : snapshot.action?.kind === "REOPEN" ? "Zgłoszenie ponownie otwarte" : "Komentarz zapisany w zgłoszeniu",
                description: result.cleared ? undefined : "Nie usunięto kopii roboczej z pamięci urządzenia. Ponów lokalny zapis; zmiana jest już w systemie."});
        } catch (exception) {
            if (!checkpointSaved) { draftRef.current = snapshot; setDraft(snapshot); }
            setFeedback({success: false, title: checkpointSaved ? "Nie potwierdzono zapisu w zgłoszeniu" : "Nie zapisano szkicu — wysyłka nie została rozpoczęta",
                description: `${(exception as Error).message} Roboczą notatkę zachowano.${checkpointSaved ? " Odśwież i sprawdź historię przed ponowieniem." : " Ponów zapis na urządzeniu."}`});
        } finally { savingRef.current = false; setSaving(false); }
        if (acknowledged) { await load(); }
    };

    const confirmSave = () => {
        if (!canSave || savingRef.current) { return; }
        const snapshot = readIncidentCommentDraft(draftRef.current);
        const version = draftVersion.current;
        const submit = () => { void save(snapshot, version); };
        if (!snapshot.action) { submit(); return; }
        const title = snapshot.action.kind === "RESOLVE" ? "Rozwiązać zgłoszenie?" : "Ponownie otworzyć zgłoszenie?";
        const message = snapshot.action.kind === "RESOLVE"
            ? `Zgłoszenie #${incidentId} zostanie zamknięte: ${INCIDENT_RESOLUTIONS[snapshot.action.resolution]}.\n${snapshot.text.trim() || "Bez dodatkowej notatki."}`
            : `Zgłoszenie #${incidentId} wróci do obsługi. Powód:\n${snapshot.text.trim()}`;
        if (Platform.OS === "web") { if (window.confirm(`${title}\n${message}`)) { submit(); } }
        else { Alert.alert(title, message, [{text: "Anuluj", style: "cancel"}, {text: "Potwierdź", onPress: submit}]); }
    };
    const chooseAction = (next?: IncidentDraftAction) => {
        if (savingRef.current || !draftReadyRef.current || draftRef.current.reviewRequired || draftPending) { return; }
        const {action: _previous, ...rest} = draftRef.current;
        void storeDraft({...rest, ...(next ? {action: next} : {})}).catch(() => undefined);
    };

    const discardDraft = () => {
        const clear = () => {
            if (savingRef.current) { return; }
            draftReadyRef.current = true; setDraftReady(true); setDraftReadError(null);
            void storeDraft(emptyIncidentCommentDraft()).catch(() => undefined);
        };
        const message = "Usuniemy tylko roboczą notatkę i wybrane działanie z tego urządzenia. Zmiany zapisane w systemie pozostaną w historii.";
        if (Platform.OS === "web") { if (window.confirm(message)) { clear(); } }
        else { Alert.alert("Usunąć roboczą notatkę?", message, [{text: "Anuluj", style: "cancel"}, {text: "Usuń z urządzenia", style: "destructive", onPress: clear}]); }
    };

    const openShipment = async () => {
        if (!incident || savingRef.current || loading || opening) { return; }
        const current = generation.current;
        setOpening(true);
        try {
            const code = await incidentTrackingNumber(client, incident);
            if (focused.current && current === generation.current) { router.push({pathname: "/shipment-incidents", params: {code}}); }
        } catch (exception) {
            if (focused.current && current === generation.current) { setFeedback({success: false, title: "Nie otwarto historii paczki", description: (exception as Error).message}); }
        } finally { if (focused.current && current === generation.current) { setOpening(false); } }
    };

    return <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}>
        <Text selectable style={styles.code}>Zgłoszenie #{incidentId}</Text>
        <Button label={needsReview ? "Odśwież historię przed ponowieniem" : "Odśwież zgłoszenie"} icon="refresh" variant="secondary" loading={loading} disabled={saving || draftPending}
            onPress={() => { void load(draftReadyRef.current); }}/>
        {!draftReady && !draftReadError ? <Text style={styles.hint}>Odczytywanie roboczej notatki…</Text> : null}
        {draftReadError ? <Card>
            <Banner tone="warning" title="Nie odczytano notatki z urządzenia" description={`${draftReadError} Nie nadpisano zapisanych danych.`}
                action={{label: "Ponów odczyt", onPress: () => { void restoreDraft(); }}}/>
            <Button label="Usuń nieodczytany szkic" variant="ghost" disabled={saving} onPress={discardDraft}/>
        </Card> : null}
        {draftError ? <Banner tone="warning" title="Nie potwierdzono lokalnego zapisu notatki" description="Aktualna wersja jest w tym widoku. Ponów zapis przed wyjściem."
            action={{label: "Ponów lokalny zapis", onPress: () => {
                if (!savingRef.current && draftReadyRef.current) { void storeDraft(draftRef.current).catch(() => undefined); }
            }}}/> : null}
        {loading ? <ActivityIndicator color={colors.primary}/> : null}
        {error ? <Banner tone="warning" title="Nie odczytano przypisanego zgłoszenia" description={error}/> : null}
        {feedback ? <Banner tone={feedback.success ? "success" : "warning"} title={feedback.title} description={feedback.description}/> : null}
        {incident ? <Card>
            <Text selectable style={styles.code}>{incident.trackingNumber || "Numer paczki nieustalony"}</Text>
            <Text style={styles.title}>{INCIDENT_CATEGORIES[incident.category]}</Text>
            <View style={styles.pills}><Pill label={INCIDENT_STATUSES[incident.status]} tone={incident.status === "RESOLVED" ? "success" : "warning"}/>
                <Pill label={INCIDENT_SEVERITIES[incident.severity]} tone={incident.severity === "CRITICAL" ? "danger" : "neutral"}/></View>
            {incident.description ? <Text style={styles.text}>{incident.description}</Text> : null}
            <Text style={styles.hint}>Zgłoszono: {formatDateTime(incident.reportedAt)}</Text>
            <Text style={styles.hint}>Ostatnia aktywność: {formatDateTime(incidentLastActivity(incident))}</Text>
            <IncidentResolutionDetails incident={incident}/>
            <Text style={styles.hint}>Odczyt: {formatDateTime(loadedAt)}</Text>
            <Button label="Wszystkie zgłoszenia tej paczki" icon="history" variant="secondary" loading={opening} disabled={saving || loading}
                onPress={() => { void openShipment(); }}/>
        </Card> : null}
        {incident || !incidentCommentDraftIsEmpty(draft) ? <Card>
            <SectionLabel>Zapis w tej sprawie</SectionLabel>
            <View style={styles.pills}>
                <Chip label="Komentarz" selected={!action} disabled={editorLocked || incident?.status === "RESOLVED"} onPress={() => chooseAction()}/>
                <Chip label="Rozwiąż" selected={action?.kind === "RESOLVE"} disabled={editorLocked || incident?.status === "RESOLVED"}
                    onPress={() => chooseAction({kind: "RESOLVE", resolution: "EXPLAINED"})}/>
                <Chip label="Otwórz ponownie" selected={action?.kind === "REOPEN"} disabled={editorLocked || incident?.status !== "RESOLVED"}
                    onPress={() => chooseAction({kind: "REOPEN"})}/>
            </View>
            {action?.kind === "RESOLVE" ? <Disclosure title={`Sposób rozwiązania: ${INCIDENT_RESOLUTIONS[action.resolution]}`}>
                <Text style={styles.hint}>Wybierz wynik wykonanych czynności. Zapis zamknie zgłoszenie. Nie zmienia adresu ani innych danych paczki.</Text>
                <View style={styles.pills}>{TERMINAL_INCIDENT_RESOLUTIONS.map((resolution) => <Chip key={resolution} label={INCIDENT_RESOLUTIONS[resolution]}
                    selected={action.resolution === resolution} disabled={editorLocked} onPress={() => chooseAction({kind: "RESOLVE", resolution})}/>)}</View>
            </Disclosure> : null}
            <Field label={action?.kind === "RESOLVE" ? `Notatka rozwiązania (${noteRequired ? "wymagana" : "opcjonalna"})` : action?.kind === "REOPEN" ? "Powód ponownego otwarcia" : "Treść komentarza"}
                multiline maxLength={MAX_INCIDENT_TEXT} value={comment} onChangeText={(value) => {
                    if (!savingRef.current && draftReadyRef.current && !draftRef.current.reviewRequired) { void storeDraft({...draftRef.current, text: value}).catch(() => undefined); }
                }} editable={!saving && draftReady && !needsReview} placeholder="Co ustalono lub wykonano?" style={styles.textArea}/>
            <Text style={styles.hint}>{comment.length}/{MAX_INCIDENT_TEXT}. Notatka i działanie są robocze do potwierdzenia zapisu.</Text>
            <Text style={styles.hint}>{!draftReady ? "Nie potwierdzono odczytu zapisanej notatki." : draftPending ? "Zapisywanie na urządzeniu…" : draftError ? "Bieżąca wersja wymaga ponowienia zapisu na urządzeniu." : "Szkic jest zachowywany dla tego operatora, serwera i zgłoszenia. Nie jest wysyłany automatycznie."}</Text>
            {needsReview ? <Banner tone="warning" title="Sprawdź historię przed kolejną próbą" description="Poprzednia próba mogła zostać zapisana. Odśwież historię i sprawdź wynik działania przed ponowieniem."/> : null}
            {incident && !statusMatches ? <Banner tone="info" title={incident.status === "RESOLVED" ? "Sprawa jest rozwiązana" : "Sprawa jest już otwarta"}
                description={incidentCommentDraftIsEmpty(draft) ? "Wybierz działanie dostępne dla aktualnego stanu sprawy." : "Wybierz działanie dostępne dla aktualnego stanu. Zachowano roboczy tekst i poprzedni wybór."}/> : null}
            <Button label={action?.kind === "RESOLVE" ? "Rozwiąż zgłoszenie" : action?.kind === "REOPEN" ? "Otwórz zgłoszenie ponownie" : "Zapisz komentarz w zgłoszeniu"}
                icon="upload" loading={saving} disabled={!canSave} onPress={confirmSave}/>
            {!incidentCommentDraftIsEmpty(draft) ? <Button label="Usuń roboczą notatkę z urządzenia" variant="ghost" disabled={saving || !draftReady} onPress={discardDraft}/> : null}
        </Card> : null}
        {incident ? <>
            <SectionLabel>{`Historia (${Math.min(entryLimit, entries.length)}/${entries.length}) — najnowsze najpierw`}</SectionLabel>
            {entries.slice(0, entryLimit).map((entry, index) => <Card key={`${entry.occurredAt}.${index}`}>
                <Text style={styles.title}>{INCIDENT_ENTRY_LABELS[entry.type] || entry.type}</Text>
                <Text style={styles.hint}>{formatDateTime(entry.occurredAt)} · {entry.actor.username || "—"}</Text>
                {entry.text ? <Text style={styles.text}>{entry.text}</Text> : null}
            </Card>)}
            {entryLimit < entries.length ? <Button label={`Pokaż kolejne wpisy (pozostało ${entries.length - entryLimit})`} variant="secondary" onPress={() => setEntryLimit((current) => current + 10)}/> : null}
            <ReportButton title="Historia przypisanego zgłoszenia" filename="manager-zgloszenie.txt" disabled={loading || saving || Boolean(error)}
                message={incidentHistoryReport([incident], {trackingNumber: incident.trackingNumber || "numer nieustalony", totalIncidents: 1, loadedAt})}/>
        </> : null}
    </ScrollView>;
}

const styles = StyleSheet.create({
    content: {padding: spacing.lg, gap: spacing.md}, pills: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    code: {...typography.code, color: colors.text, fontSize: 17, fontWeight: "700"}, title: {color: colors.text, fontSize: 16, fontWeight: "700"},
    text: {color: colors.text, fontSize: 14}, hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19},
    textArea: {minHeight: 100, textAlignVertical: "top"},
});
