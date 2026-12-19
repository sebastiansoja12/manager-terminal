import {router, useFocusEffect, useLocalSearchParams} from "expo-router";
import React, {useCallback, useMemo, useRef, useState} from "react";
import {ActivityIndicator, FlatList, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {readJsonEntries} from "../state/storage";
import {useTerminal} from "../state/TerminalContext";
import {deliveryDraftPrefix, listDeliveryDrafts} from "../terminal/deliveryDraft";
import type {DeliveryDraft} from "../terminal/deliveryDraft";
import {INCIDENT_RESOLUTIONS, incidentCommentDraftPrefix, listIncidentCommentDrafts} from "../terminal/incidents";
import type {IncidentCommentDraft} from "../terminal/incidents";
import {statusLabel} from "../terminal/deliveries";
import {formatDateTime} from "../terminal/shipmentLookup";
import {Banner, Button, Card, Chip, Field, Pill, SectionLabel} from "../ui/components";
import {colors, spacing} from "../ui/theme";

type DraftKind = "ALL" | "DELIVERY" | "INCIDENT";
type DraftRow = {kind: "DELIVERY"; id: string; draft: DeliveryDraft} | {kind: "INCIDENT"; id: string; draft: IncidentCommentDraft};

export default function DeliveryDraftsScreen() {
    const {user, serverUrl} = useTerminal();
    const {kind, review} = useLocalSearchParams<{kind?: string; review?: string}>();
    const initialReview = review === "1";
    const initialKind: DraftKind = initialReview ? "INCIDENT" : kind === "INCIDENT" || kind === "DELIVERY" ? kind : "ALL";
    return user ? <DraftWorkspace key={JSON.stringify([serverUrl, user.userId.value, initialKind, initialReview])} serverUrl={serverUrl} userId={user.userId.value} initialKind={initialKind} initialReview={initialReview}/>
        : <Banner tone="warning" title="Zaloguj się, aby zobaczyć swoje notatki"/>;
}
function DraftWorkspace({serverUrl, userId, initialKind, initialReview}: {serverUrl: string; userId: number | string; initialKind: DraftKind; initialReview: boolean}) {
    const insets = useSafeAreaInsets();
    const [drafts, setDrafts] = useState<DraftRow[]>([]);
    const [kind, setKind] = useState<DraftKind>(initialKind);
    const [reviewOnly, setReviewOnly] = useState(initialReview);
    const [invalid, setInvalid] = useState(0);
    const [query, setQuery] = useState("");
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const focused = useRef(false);
    const generation = useRef(0);
    const load = useCallback(async () => {
        const current = ++generation.current;
        setLoading(true); setError(null);
        try {
            const [deliveryEntries, incidentEntries] = await Promise.all([
                readJsonEntries(deliveryDraftPrefix(serverUrl, userId)), readJsonEntries(incidentCommentDraftPrefix(serverUrl, userId)),
            ]);
            const deliveries = listDeliveryDrafts(deliveryEntries, serverUrl, userId);
            const incidents = listIncidentCommentDrafts(incidentEntries, serverUrl, userId);
            const rows: DraftRow[] = [...deliveries.drafts.map((entry) => ({kind: "DELIVERY" as const, id: entry.deliveryId, draft: entry.draft})),
                ...incidents.drafts.map((entry) => ({kind: "INCIDENT" as const, id: entry.incidentId, draft: entry.draft}))];
            rows.sort((left, right) => (Date.parse(right.draft.updatedAt || "") || 0) - (Date.parse(left.draft.updatedAt || "") || 0));
            if (focused.current && generation.current === current) { setDrafts(rows); setInvalid(deliveries.invalidCount + incidents.invalidCount); }
        } catch (exception) {
            if (focused.current && generation.current === current) { setDrafts([]); setInvalid(0); setError((exception as Error).message); }
        } finally { if (focused.current && generation.current === current) { setLoading(false); } }
    }, [serverUrl, userId]);
    useFocusEffect(useCallback(() => {
        focused.current = true; void load();
        return () => { focused.current = false; generation.current++; };
    }, [load]));
    const visible = useMemo(() => {
        const term = query.trim().toLocaleLowerCase("pl-PL");
        return drafts.filter((row) => {
            if (kind !== "ALL" && row.kind !== kind) { return false; }
            if (reviewOnly && (row.kind !== "INCIDENT" || !row.draft.reviewRequired)) { return false; }
            const values = row.kind === "INCIDENT" ? [row.id, row.draft.text, row.draft.action?.kind === "RESOLVE" ? `Rozwiązanie ${INCIDENT_RESOLUTIONS[row.draft.action.resolution]}` : row.draft.action ? "Ponowne otwarcie" : "Komentarz", row.draft.reviewRequired ? "sprawdź historię" : ""]
                : [row.id, row.draft.attemptComment, row.draft.stepComment, statusLabel(row.draft.attemptStatus)];
            return !term || values.some((text) => text.toLocaleLowerCase("pl-PL").includes(term));
        });
    }, [drafts, query, kind, reviewOnly]);
    return <FlatList data={visible} keyExtractor={(item) => `${item.kind}.${item.id}`} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
        contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}
        ListHeaderComponent={<View style={styles.group}>
            <SectionLabel>{`Robocze notatki (${visible.length}/${drafts.length})`}</SectionLabel>
            <Text style={styles.hint}>Zapisane na tym urządzeniu dla bieżącego operatora i serwera. Przegląd działa bez sieci. Komentarze nie są wysyłane automatycznie — otwórz dostawę lub zgłoszenie.</Text>
            <View style={styles.filters}><Chip label="Wszystkie" selected={kind === "ALL"} onPress={() => { setKind("ALL"); setReviewOnly(false); }}/>
                <Chip label={`Dostawy (${drafts.filter((row) => row.kind === "DELIVERY").length})`} selected={kind === "DELIVERY"} onPress={() => { setKind("DELIVERY"); setReviewOnly(false); }}/>
                <Chip label={`Zgłoszenia (${drafts.filter((row) => row.kind === "INCIDENT").length})`} selected={kind === "INCIDENT" && !reviewOnly} onPress={() => { setKind("INCIDENT"); setReviewOnly(false); }}/>
                <Chip label={`Sprawdź historię (${drafts.filter((row) => row.kind === "INCIDENT" && row.draft.reviewRequired).length})`} selected={reviewOnly}
                    onPress={() => { setKind("INCIDENT"); setReviewOnly((value) => !value); }}/></View>
            {reviewOnly ? <Text style={styles.hint}>Te próby zapisu wymagają sprawdzenia historii w systemie przed kolejną wysyłką. Samo otwarcie szkicu ich nie ponawia.</Text> : null}
            <Field label="Szukaj w notatkach" icon="search" value={query} onChangeText={setQuery} placeholder="Treść lub identyfikator dostawy albo zgłoszenia"/>
            <Button label="Odśwież notatki" icon="refresh" variant="secondary" loading={loading} onPress={() => { void load(); }}/>
            {error ? <Banner tone="warning" title="Nie odczytano notatek z urządzenia" description={error}/> : null}
            {invalid ? <Banner tone="warning" title={`Nie odczytano ${invalid} zapisanych notatek`} description="Dane pozostają na urządzeniu. Nie uznajemy ich za puste. Sprawdź zapis lub skontaktuj się ze wsparciem."/> : null}
            {loading ? <ActivityIndicator color={colors.primary}/> : null}
        </View>}
        renderItem={({item}) => {
            if (item.kind === "INCIDENT") {
                return <Card>
                    <Pill label={item.draft.action?.kind === "RESOLVE" ? `Rozwiązanie: ${INCIDENT_RESOLUTIONS[item.draft.action.resolution]}` : item.draft.action ? "Ponowne otwarcie zgłoszenia" : "Komentarz do zgłoszenia"}/>
                    <Text selectable style={styles.text}>{item.draft.text || (item.draft.reviewRequired ? "Wymaga sprawdzenia wcześniejszej próby zapisu" : "Bez dodatkowej notatki")}</Text>
                    <Text selectable style={styles.hint}>Zgłoszenie: #{item.id}</Text>
                    <Text style={styles.hint}>{item.draft.updatedAt ? `Zmiana robocza: ${formatDateTime(item.draft.updatedAt)}` : "Brak daty zapisu"}</Text>
                    {item.draft.reviewRequired ? <Pill tone="warning" label="Sprawdź historię przed ponowieniem"/> : null}
                    <Button label="Otwórz zgłoszenie i notatkę" variant="secondary" onPress={() => router.push({pathname: "/incident", params: {incidentId: item.id}})}/>
                </Card>;
            }
            const {id: deliveryId, draft} = item;
            return <Card>
                <Pill label="Notatka do dostawy"/>
                <Text selectable style={styles.text}>{draft.stepComment || draft.attemptComment || statusLabel(draft.attemptStatus)}</Text>
                <Text selectable style={styles.hint}>Dostawa: {deliveryId}</Text>
                <Text style={styles.hint}>{draft.updatedAt ? `Zmiana robocza: ${formatDateTime(draft.updatedAt)}` : "Brak daty zapisu"}</Text>
                {draft.attemptStatus ? <Pill label={`Próba: ${statusLabel(draft.attemptStatus)}`}/> : null}
                {draft.stepComment ? <Pill label={draft.stepNumber !== null ? `Komentarz do kroku ${draft.stepNumber}` : "Komentarz wymaga wyboru kroku"}/> : null}
                {draft.stepComment && draft.attemptComment ? <Text style={styles.hint}>Opis próby: {draft.attemptComment}</Text> : null}
                <Button label="Otwórz dostawę i notatkę" variant="secondary" onPress={() => router.push({pathname: "/delivery", params: {deliveryId}})}/>
            </Card>;
        }}
        ListEmptyComponent={!loading && !error ? <Text style={styles.hint}>{query || kind !== "ALL" ? "Brak notatek pasujących do wybranych filtrów." : invalid ? "Pozostały nieczytelne dane wymagające sprawdzenia." : "Brak zapisanych roboczych notatek."}</Text> : undefined}/>;
}
const styles = StyleSheet.create({content: {padding: spacing.lg, gap: spacing.md}, group: {gap: spacing.md}, filters: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm}, text: {color: colors.text, fontSize: 15}, hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19}});
