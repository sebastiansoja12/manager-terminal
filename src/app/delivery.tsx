import * as Haptics from "expo-haptics";
import {router, Stack, useFocusEffect, useLocalSearchParams, usePreventRemove} from "expo-router";
import React, {useCallback, useEffect, useRef, useState} from "react";
import {ActivityIndicator, Alert, AppState, Linking, Platform, ScrollView, StyleSheet, Text, TextInput, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {ApiError, ManagerClient} from "../api/client";
import {useTerminal} from "../state/TerminalContext";
import {readJson, writeJson} from "../state/storage";
import {appendAttemptTemplate, DELIVERY_ATTEMPT_TEMPLATES, deliveryDraftIsEmpty, deliveryDraftKey, draftCommentStep, emptyDeliveryDraft, readDeliveryDraft} from "../terminal/deliveryDraft";
import type {DeliveryDraft} from "../terminal/deliveryDraft";
import {
    ATTEMPT_STATUSES,
    DELIVERY_METHOD_LABELS,
    Delivery,
    DeliverySignature,
    DeliveryStep,
    LIFECYCLE_LABELS,
    SIGNATURE_METHOD_LABELS,
    attemptsLabel,
    deliveryTone,
    isOpen,
    isOverdue,
    latestStep,
    loadDeliveryRouteParcel,
    statusLabel,
} from "../terminal/deliveries";
import {formatDateTime, ShipmentLookupDetails} from "../terminal/shipmentLookup";
import {deliveryVisitReport, groupRouteStops, routeAddress, routeNavigationUrl} from "../terminal/route";
import type {RouteParcel} from "../terminal/route";
import type {PalletDetails} from "../terminal/pallet";
import type {ScanMode} from "../terminal/types";
import {Banner, Button, Card, Chip, Disclosure, IconButton, Pill, SectionLabel} from "../ui/components";
import type {IconName} from "../ui/Icon";
import {colors, radius, spacing, typography} from "../ui/theme";
import {AddressNoteLink} from "../ui/AddressNoteLink";
import {ReportButton} from "../ui/ReportButton";
import {SignaturePreview} from "../ui/SignaturePreview";

const SCAN_ACTIONS: {mode: ScanMode; label: string; icon: IconName; primary?: boolean}[] = [
    {mode: "HANDOVER", label: "Doręcz", icon: "check", primary: true},
    {mode: "MISS", label: "Nieobecny", icon: "door"},
    {mode: "REJECT", label: "Odmowa", icon: "reject"},
];

const OUTCOME_LABELS: Record<string, string> = {IN_PROGRESS: "W toku", SUCCEEDED: "Udana", FAILED: "Nieudana"};

const describeError = (error: Error) => (error instanceof ApiError && error.status === 409
    ? "Dostawa jest zakończona lub anulowana — nie można jej już zmienić."
    : error.message);

function StepRow({step, last}: {step: DeliveryStep; last: boolean}) {
    const failed = step.outcome === "FAILED";
    return (
        <View style={styles.step}>
            <View style={styles.stepRail}>
                <View style={[styles.stepDot, failed && styles.stepDotFailed, step.outcome === "SUCCEEDED" && styles.stepDotSucceeded]}/>
                {last ? null : <View style={styles.stepLine}/>}
            </View>
            <View style={styles.stepBody}>
                <Text style={styles.stepTitle}>
                    {statusLabel(step.deliveryStatus)}{step.outcome ? ` · ${OUTCOME_LABELS[step.outcome] || step.outcome}` : ""}
                </Text>
                {step.attemptedAt ? <Text style={styles.stepMeta}>{formatDateTime(step.attemptedAt)}</Text> : null}
                {step.comment ? <Text style={[styles.stepComment, failed && styles.stepCommentFailed]}>{step.comment}</Text> : null}
            </View>
        </View>
    );
}

export default function DeliveryScreen() {
    const {client, user, serverUrl} = useTerminal();
    const {deliveryId} = useLocalSearchParams<{deliveryId: string}>();
    const draftKey = deliveryDraftKey(serverUrl, user?.userId.value || "", deliveryId);
    return client && user && deliveryId ? <DeliveryWorkspace key={draftKey} client={client} deliveryId={deliveryId} draftKey={draftKey}/>
        : <Banner tone="warning" title="Zaloguj się i wybierz dostawę"/>;
}

function DeliveryWorkspace({client, deliveryId, draftKey}: {client: ManagerClient; deliveryId: string; draftKey: string}) {
    const insets = useSafeAreaInsets();
    const {addScan} = useTerminal();
    const [delivery, setDelivery] = useState<Delivery | null>(null);
    const [shipment, setShipment] = useState<ShipmentLookupDetails | null>(null);
    const [signature, setSignature] = useState<DeliverySignature | null>(null);
    const [destination, setDestination] = useState<RouteParcel | null>(null);
    const [pallet, setPallet] = useState<PalletDetails | null>(null);
    const [palletError, setPalletError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [draft, setDraft] = useState<DeliveryDraft>(emptyDeliveryDraft);
    const draftRef = useRef(draft);
    const {attemptStatus, attemptComment, stepComment} = draft;
    const [draftReady, setDraftReady] = useState(false);
    const [draftPending, setDraftPending] = useState(false);
    const [draftError, setDraftError] = useState(false);
    const [templateError, setTemplateError] = useState<string | null>(null);
    const [allowLeave, setAllowLeave] = useState(false);
    const draftWrites = useRef(Promise.resolve());
    const draftVersion = useRef(0);
    const draftWriteError = useRef(false);
    const [saving, setSaving] = useState<"attempt" | "comment" | null>(null);
    const [feedback, setFeedback] = useState<{tone: "success" | "danger"; title: string; description?: string} | null>(null);
    const generation = useRef(0);
    const focused = useRef(false);
    const savingRef = useRef(false);
    const refreshingRef = useRef(false);

    const saveDraft = useCallback((next: DeliveryDraft) => {
        const version = ++draftVersion.current;
        setDraftPending(true);
        draftWrites.current = draftWrites.current.then(() => writeJson(draftKey, deliveryDraftIsEmpty(next) ? null : next, true))
            .then(() => { if (version === draftVersion.current) { draftWriteError.current = false; setDraftError(false); setDraftPending(false); } })
            .catch(() => { if (version === draftVersion.current) { draftWriteError.current = true; setDraftError(true); setDraftPending(false); } });
    }, [draftKey]);
    useFocusEffect(useCallback(() => {
        let active = true;
        setDraftReady(false);
        void (async () => {
            await draftWrites.current;
            const restored = draftWriteError.current ? draftRef.current : readDeliveryDraft(await readJson<unknown>(draftKey, null));
            if (active) { draftRef.current = restored; setDraft(restored); setDraftReady(true); }
        })();
        return () => { active = false; };
    }, [draftKey]));
    const applyDraft = (next: DeliveryDraft) => {
        const snapshot = {...next, updatedAt: new Date().toISOString()};
        draftRef.current = snapshot; setDraft(snapshot); saveDraft(snapshot);
    };
    usePreventRemove(!allowLeave && (saving !== null || draftPending || draftError), ({repeat}) => {
        if (saving || draftPending) {
            const message = "Trwa zapisywanie danych. Zaczekaj na wynik.";
            if (Platform.OS === "web") { window.alert(message); } else { Alert.alert("Zapis w toku", message); }
            return;
        }
        const leave = () => { setAllowLeave(true); repeat(); };
        const message = "Nie zapisano aktualnej notatki na urządzeniu. Po wyjściu może pozostać poprzednia wersja. Wyjść mimo to?";
        if (Platform.OS === "web") { if (window.confirm(message)) { leave(); } }
        else { Alert.alert("Notatka nie została zapisana", message, [{text: "Zostań", style: "cancel"}, {text: "Wyjdź bez zapisu", style: "destructive", onPress: leave}]); }
    });
    const updateDraft = (change: Partial<DeliveryDraft>) => {
        if (draftReady && !savingRef.current) { applyDraft({...draftRef.current, ...change}); }
    };

    const fetchDelivery = useCallback(async () => {
        if (savingRef.current) { return; }
        const current = ++generation.current;
        const active = () => focused.current && current === generation.current;
        refreshingRef.current = true;
        setRefreshing(true);
        try {
            const loaded = await client.delivery(deliveryId);
            if (!active()) { return; }
            const shipmentRequest = loaded.targetType === "SHIPMENT" && loaded.shipmentId ? client.shipmentById(loaded.shipmentId) : Promise.resolve(null);
            let palletFailure: string | null = null;
            const [details, target, palletDetails, proof] = await Promise.all([
                shipmentRequest.catch(() => null),
                loaded.targetType === "SHIPMENT" ? loadDeliveryRouteParcel({
                    shipmentById: async () => { const result = await shipmentRequest; if (!result) { throw new Error("Brak danych przesyłki"); } return result; },
                    pickupPoint: (id) => client.pickupPoint(id),
                }, loaded) : Promise.resolve(null),
                loaded.targetType === "PALLET" ? client.palletById(loaded.targetId).catch((exception: Error) => { palletFailure = exception.message; return null; }) : Promise.resolve(null),
                loaded.steps.some((deliveryStep) => deliveryStep.signatureId) ? client.deliverySignature(loaded.id).catch(() => null) : Promise.resolve(null),
            ]);
            if (!active() || savingRef.current) { return; }
            setDelivery(loaded); setShipment(details); setDestination(target); setPallet(palletDetails); setPalletError(palletFailure);
            setSignature(proof); setError(null);
        } catch (exception) {
            if (active()) {
                setError(exception instanceof ApiError && exception.status === 404 ? "Dostawa nie istnieje." : (exception as Error).message);
                if (exception instanceof ApiError && [401, 403, 404].includes(exception.status)) {
                    setDelivery(null); setShipment(null); setDestination(null); setPallet(null); setSignature(null);
                }
            }
        } finally {
            if (active()) { refreshingRef.current = false; setLoading(false); setRefreshing(false); }
        }
    }, [client, deliveryId]);

    useFocusEffect(useCallback(() => {
        focused.current = true;
        void fetchDelivery();
        return () => { focused.current = false; generation.current++; };
    }, [fetchDelivery]));

    useEffect(() => {
        const subscription = AppState.addEventListener("change", (state) => {
            if (state === "active" && focused.current) { void fetchDelivery(); }
        });
        return () => subscription.remove();
    }, [fetchDelivery]);

    const retry = () => {
        void fetchDelivery();
    };

    const trackingNumber = shipment?.shipment.trackingNumber.value || null;
    const displayNumber = pallet?.trackingNumber || trackingNumber;

    const openScanner = (mode: ScanMode) => {
        if (!trackingNumber || error || refreshingRef.current || savingRef.current) {
            return;
        }
        const outcome = addScan(mode, trackingNumber, "MANUAL");
        if (outcome === "queued") {
            router.push({pathname: "/history", params: {code: trackingNumber, queued: "1"}});
            return;
        }
        if (Platform.OS !== "web") {
            Haptics.notificationAsync(outcome === "invalid"
                ? Haptics.NotificationFeedbackType.Error
                : Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        }
        router.push({pathname: "/scanner", params: {mode}});
    };

    const registerAttempt = () => {
        if (!draftReady || !delivery || !attemptStatus || savingRef.current || refreshingRef.current || error) {
            return;
        }
        savingRef.current = true;
        generation.current++;
        setSaving("attempt");
        setFeedback(null);
        client.registerDeliveryAttempt(delivery.id, attemptStatus, attemptComment.trim() || null)
            .then((updated) => {
                setDelivery(updated);
                applyDraft({...draftRef.current, attemptStatus: null, attemptComment: ""});
                setFeedback({tone: "success", title: "Próba zapisana"});
            })
            .catch((exception: Error) => setFeedback({tone: "danger", title: "Nie zapisano próby", description: describeError(exception)}))
            .finally(() => { savingRef.current = false; setSaving(null); });
    };

    const step = delivery ? latestStep(delivery) : null;
    const commentTarget = delivery ? draftCommentStep(draft, delivery.steps) : null;

    const commentStep = () => {
        if (!draftReady || !delivery || !commentTarget || !stepComment.trim() || savingRef.current || refreshingRef.current || error) {
            return;
        }
        savingRef.current = true;
        generation.current++;
        setSaving("comment");
        setFeedback(null);
        client.commentDeliveryStep(delivery.id, commentTarget.stepNumber, stepComment.trim())
            .then((updated) => {
                setDelivery(updated);
                applyDraft({...draftRef.current, stepComment: "", stepNumber: null});
                setFeedback({tone: "success", title: "Komentarz zapisany"});
            })
            .catch((exception: Error) => setFeedback({tone: "danger", title: "Nie zapisano komentarza", description: describeError(exception)}))
            .finally(() => { savingRef.current = false; setSaving(null); });
    };

    if (loading) {
        return <ActivityIndicator style={styles.loader} color={colors.primary}/>;
    }

    if (!delivery) {
        return (
            <View style={styles.content}>
                <Stack.Screen options={{title: "Dostawa"}}/>
                <Banner tone="danger" title="Nie udało się pobrać dostawy" description={error} action={{label: "Ponów", onPress: retry}}/>
            </View>
        );
    }

    const open = isOpen(delivery) && !error;
    const address = destination ? routeAddress(destination.destination) : null;
    const stop = destination ? groupRouteStops([destination])[0] : null;
    const navigationUrl = stop ? routeNavigationUrl(stop, Platform.OS) : null;
    const attempts = attemptsLabel(delivery);
    const steps = [...delivery.steps].sort((left, right) => right.stepNumber - left.stepNumber);

    return (
        <ScrollView style={styles.root} contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}
                    keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
            <Stack.Screen options={{title: displayNumber || "Dostawa", headerRight: () => <IconButton icon="refresh" label="Odśwież dostawę" disabled={refreshing || saving !== null} onPress={retry}/>}}/>

            {error ? <Banner tone="danger" title="Nie odświeżono dostawy" description={error}/> : null}

            <View style={styles.pills}>
                <Pill tone={deliveryTone(delivery)} dot label={statusLabel(delivery.deliveryStatus)}/>
                <Pill label={LIFECYCLE_LABELS[delivery.lifecycleStatus] || delivery.lifecycleStatus}/>
                {delivery.type === "RETURN" ? <Pill tone="warning" label="Zwrot"/> : null}
                {attempts ? <Pill tone="warning" label={attempts}/> : null}
            </View>

            {feedback ? <Banner tone={feedback.tone} title={feedback.title} description={feedback.description}/> : null}
            {draftError ? <Banner tone="warning" title="Nie zapisano notatki na urządzeniu" description="Treść pozostaje na ekranie. Ponów zapis przed wyjściem."
                                 action={{label: "Ponów zapis", onPress: () => saveDraft(draft)}}/> : null}
            {draftReady && !deliveryDraftIsEmpty(draft) ? <Banner tone="info" title={draftPending ? "Zapisywanie notatki…" : draftError ? "Notatka dostępna na ekranie" : "Notatka robocza zapisana na urządzeniu"}
                description="Do systemu trafi po naciśnięciu przycisku zapisu próby lub komentarza."/> : null}
            {!open && draftReady && (attemptStatus || attemptComment.trim()) ? <Card>
                <SectionLabel>Robocza próba doręczenia</SectionLabel>
                <Text style={styles.hint}>Dostawa nie pozwala teraz zapisać próby. Zachowano status i opis.</Text>
                <Text selectable style={styles.instructions}>{attemptComment || statusLabel(attemptStatus)}</Text>
            </Card> : null}

            {destination ? (
                <Card>
                    <View style={styles.partyRow}>
                        <View style={styles.partyText}>
                            <SectionLabel>Cel dostawy</SectionLabel>
                            {destination.recipient ? <Text style={styles.partyName}>{destination.recipient}</Text> : null}
                            {address && address !== "—" ? <Text style={styles.partyAddress}>{address}</Text> : null}
                        </View>
                        <View style={styles.partyActions}>
                            {destination.telephoneNumber ? (
                                <IconButton icon="phone" label={`Zadzwoń: ${destination.telephoneNumber}`} tone="success" size={42} disabled={refreshing || Boolean(error)}
                                            onPress={() => { void Linking.openURL(`tel:${destination.telephoneNumber}`).catch(() => setFeedback({tone: "danger", title: "Nie udało się otworzyć telefonu"})); }}/>
                            ) : null}
                            {navigationUrl ? (
                                <IconButton icon="navigate" label="Nawiguj do celu dostawy" tone="info" size={42} disabled={refreshing || Boolean(error)}
                                            onPress={() => { void Linking.openURL(navigationUrl).catch(() => setFeedback({tone: "danger", title: "Nie udało się otworzyć nawigacji"})); }}/>
                            ) : null}
                        </View>
                    </View>
                    {destination.issue ? <Banner tone="warning" title="Sprawdź cel dostawy" description={destination.issue}/> : null}
                    {(delivery.method === "PICKUP_POINT" || delivery.method === "LOCKER") && delivery.deliveryPickupPointId ? <Button label="Godziny i dane punktu docelowego" icon="mapPin" variant="secondary"
                        onPress={() => router.push({pathname: "/pickup-point", params: {pickupPointId: delivery.deliveryPickupPointId!}})}/> : null}
                    <AddressNoteLink address={destination.destination} disabled={refreshing || Boolean(error) || saving !== null}/>
                    <Disclosure title="Kontakt i karta wizyty" hint="Dane celu dostawy do ręcznego udostępnienia">
                        {destination.telephoneNumber ? <Text selectable style={styles.instructions}>Telefon: {destination.telephoneNumber}</Text> : null}
                        {destination.instructions ? <Text selectable style={styles.instructions}>{destination.instructions}</Text> : null}
                        <Text style={styles.hint}>Karta zawiera adres, odbiorcę lub punkt, telefon i instrukcje dostawy. Twoje prywatne wskazówki do adresu pozostają poza kartą.</Text>
                        <ReportButton title="Karta wizyty" filename="manager-karta-wizyty.txt" message={deliveryVisitReport(destination)} disabled={refreshing || Boolean(error) || saving !== null}/>
                    </Disclosure>
                </Card>
            ) : null}

            {open && trackingNumber ? <Button label="Doręcz paczkę" icon="handover" disabled={refreshing || saving !== null} large onPress={() => openScanner("HANDOVER")}/> : null}
            {open ? <Disclosure title="Inny wynik doręczenia" hint="Nieobecność, odmowa lub zapisana próba" defaultOpen={Boolean(attemptStatus || attemptComment.trim())}>
                {trackingNumber ? <View style={styles.actions}>{SCAN_ACTIONS.filter((action) => !action.primary).map((action) => <Button key={action.mode} label={action.label} icon={action.icon} variant="secondary" disabled={refreshing || saving !== null} onPress={() => openScanner(action.mode)} style={styles.action}/>)}</View> : null}


            {open ? (
                <Card>
                    <SectionLabel>Zgłoś próbę doręczenia</SectionLabel>
                    <View style={styles.chips}>
                        {ATTEMPT_STATUSES.map((entry) => (
                            <Chip key={entry.status} label={entry.label} selected={attemptStatus === entry.status}
                                  onPress={() => updateDraft({attemptStatus: attemptStatus === entry.status ? null : entry.status})}/>
                        ))}
                    </View>
                    {attemptStatus ? (
                        <Text style={styles.hint}>{ATTEMPT_STATUSES.find((entry) => entry.status === attemptStatus)?.description}</Text>
                    ) : null}
                    <TextInput
                        accessibilityLabel="Komentarz do próby"
                        placeholder="Komentarz (opcjonalnie)"
                        placeholderTextColor={colors.textMuted}
                        value={attemptComment}
                        onChangeText={(text) => updateDraft({attemptComment: text})}
                        multiline
                        maxLength={500}
                        editable={!saving && draftReady}
                        style={styles.input}
                    />
                    <Disclosure title="Gotowe opisy próby" hint="Wybierz opis i dopasuj go do sytuacji">
                        <View style={styles.chips}>{DELIVERY_ATTEMPT_TEMPLATES.map((template) => <Chip key={template} label={template} onPress={() => {
                            if (!draftReady || savingRef.current) { return; }
                            try { updateDraft({attemptComment: appendAttemptTemplate(draftRef.current.attemptComment, template)}); setTemplateError(null); }
                            catch (exception) { setTemplateError((exception as Error).message); }
                        }}/>)}</View>
                        <Text style={styles.hint}>Szablon uzupełnia tylko opis. Wybierz właściwy status i zapisz próbę osobno.</Text>
                    </Disclosure>
                    {templateError ? <Banner tone="warning" title="Nie dodano gotowego opisu" description={templateError}/> : null}
                    <Button label="Zapisz próbę" icon="check" disabled={!draftReady || !attemptStatus || refreshing || saving !== null} loading={saving === "attempt"}
                            onPress={registerAttempt}/>
                </Card>
            ) : null}

            </Disclosure> : null}
            <Disclosure title="Szczegóły dostawy">
                <Row label="Numer śledzenia" value={displayNumber}/>
                <Row label="Referencja klienta" value={shipment?.shipment.customerReference}/>
                <Row label="Rodzaj" value={delivery.targetType === "PALLET" ? "Paleta" : "Paczka"}/>
                <Row label="Sposób" value={delivery.method ? DELIVERY_METHOD_LABELS[delivery.method] : null}/>
                <Row label="Plan" value={delivery.plannedAt
                    ? `${formatDateTime(delivery.plannedAt)}${isOverdue(delivery) ? " (po terminie)" : ""}`
                    : null}/>
                <Row label="Wymagany podpis" value={delivery.signatureRequired ? "Tak" : null}/>
                <Row label="Doręczona" value={formatDateTime(delivery.deliveredAt)}/>
                {destination?.instructions || delivery.instructions ? <Text style={styles.instructions}>{destination?.instructions || delivery.instructions}</Text> : null}
            <Button label="Historia zmian i powiązane dostawy" icon="history" variant="secondary" disabled={saving !== null}
                    onPress={() => router.push({pathname: "/delivery-history", params: {deliveryId}})}/>
            </Disclosure>

            {delivery.targetType === "PALLET" ? <Card>
                <SectionLabel>Paleta</SectionLabel>
                {palletError ? <Banner tone="warning" title="Nie odczytano danych palety" description={palletError}/> : null}
                <Row label="Identyfikator" value={delivery.targetId}/>
                {pallet ? <>
                    <Button label="Dane i historia palety" icon="history" variant="secondary"
                            onPress={() => router.push({pathname: "/pallet-lookup", params: {code: pallet.trackingNumber}})}/>
                    <Row label="Status" value={pallet.palletStatus}/>
                    <Row label="Liczba paczek" value={Array.isArray(pallet.shipmentIds) ? String(pallet.shipmentIds.length) : null}/>
                    <Row label="Plomba" value={pallet.sealNumber}/>
                    {!pallet.loadable ? <Banner tone="warning" title="Paleta ma blokadę załadunku" description={pallet.loadBlockReason}/> : null}
                    <Button label="Sprawdź zawartość palety" icon="pallet" variant="secondary"
                            onPress={() => router.push({pathname: "/pallet-check", params: {code: pallet.trackingNumber}})}/>
                </> : null}
            </Card> : null}

            {trackingNumber ? <Button label="Problemy z przesyłką" icon="alert" variant="secondary"
                                      onPress={() => router.push({pathname: "/shipment-incidents", params: {code: trackingNumber}})}/> : null}
            {open && trackingNumber ? <Button label="Znajdź przystanek w mojej trasie" icon="mapPin" variant="secondary"
                onPress={() => router.push({pathname: "/my-route", params: {code: trackingNumber}})}/> : null}

            {signature ? (
                <Card>
                    <SectionLabel>Potwierdzenie odbioru</SectionLabel>
                    <Row label="Podpisał(a)" value={signature.signerName}/>
                    <Row label="Data" value={formatDateTime(signature.signedAt)}/>
                    <Row label="Metoda" value={SIGNATURE_METHOD_LABELS[signature.signatureMethod] || signature.signatureMethod}/>
                    <SignaturePreview signature={signature.signature}/>
                </Card>
            ) : null}

            <Disclosure title={`Historia prób (${delivery.steps.length})`} hint={stepComment.trim() ? "Zachowany komentarz roboczy" : "Zarejestrowane kroki i komentarze"} defaultOpen={Boolean(stepComment.trim())}>
                {steps.length ? steps.map((entry, index) => (
                    <StepRow key={entry.stepNumber} step={entry} last={index === steps.length - 1}/>
                )) : <Text style={styles.hint}>Brak zarejestrowanych kroków.</Text>}
                {step || stepComment ? (
                    <View style={styles.commentBox}>
                        <Text style={styles.hint}>{commentTarget ? `Komentarz do kroku ${commentTarget.stepNumber}` : "Wybierz krok dla zachowanej notatki"}</Text>
                        <TextInput
                            accessibilityLabel="Komentarz do ostatniego kroku"
                            placeholder="Dodaj komentarz do ostatniego kroku"
                            placeholderTextColor={colors.textMuted}
                            value={stepComment}
                            onChangeText={(text) => updateDraft({stepComment: text, stepNumber: text.trim() ? draft.stepNumber ?? commentTarget?.stepNumber ?? null : null})}
                            multiline
                            maxLength={500}
                            editable={!saving && draftReady}
                            style={styles.input}
                        />
                        {!commentTarget && step && stepComment.trim() ? <Button label={`Przypisz notatkę do kroku ${step.stepNumber}`} variant="secondary" disabled={saving !== null}
                            onPress={() => updateDraft({stepNumber: step.stepNumber})}/> : null}
                        <Button label="Zapisz komentarz" variant="secondary" disabled={!draftReady || !commentTarget || !stepComment.trim() || refreshing || Boolean(error) || saving !== null}
                                loading={saving === "comment"} onPress={commentStep}/>
                    </View>
                ) : null}
            </Disclosure>
            {draftReady && !deliveryDraftIsEmpty(draft) ? <Button label="Usuń notatkę roboczą" icon="trash" variant="ghost" disabled={saving !== null} onPress={() => {
                const clear = () => applyDraft(emptyDeliveryDraft());
                if (Platform.OS === "web") { if (window.confirm("Usunąć zachowaną notatkę roboczą tej dostawy?")) { clear(); } }
                else { Alert.alert("Usunąć notatkę?", "Dane robocze tej dostawy zostaną usunięte z telefonu.", [{text: "Anuluj", style: "cancel"}, {text: "Usuń", style: "destructive", onPress: clear}]); }
            }}/> : null}
        </ScrollView>
    );
}

function Row({label, value}: {label: string; value?: string | null}) {
    if (!value) {
        return null;
    }
    return (
        <View style={styles.row}>
            <Text style={styles.rowLabel}>{label}</Text>
            <Text selectable style={styles.rowValue}>{value}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1, backgroundColor: colors.background},
    loader: {flex: 1, backgroundColor: colors.background},
    content: {padding: spacing.lg, gap: spacing.md},
    pills: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    partyRow: {flexDirection: "row", alignItems: "center", gap: spacing.md},
    partyText: {flex: 1, gap: 2},
    partyName: {color: colors.text, fontSize: 17, fontWeight: "700"},
    partyAddress: {color: colors.textSecondary, fontSize: 14},
    partyActions: {flexDirection: "row", gap: spacing.sm},
    row: {flexDirection: "row", justifyContent: "space-between", gap: spacing.md, paddingVertical: 6},
    rowLabel: {color: colors.textMuted, fontSize: 14},
    rowValue: {color: colors.text, fontSize: 14, fontWeight: "600", flexShrink: 1, textAlign: "right", ...typography.code},
    instructions: {color: colors.warningText, fontSize: 14, marginTop: spacing.sm},
    actions: {flexDirection: "row", gap: spacing.sm},
    action: {flex: 1, paddingHorizontal: spacing.sm},
    chips: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginBottom: spacing.sm},
    hint: {color: colors.textMuted, fontSize: 13, marginBottom: spacing.sm},
    input: {
        minHeight: 48, maxHeight: 120, paddingHorizontal: spacing.md, paddingTop: 12, paddingBottom: 12, marginBottom: spacing.sm,
        borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background,
        color: colors.text, fontSize: 15,
    },
    count: {color: colors.textMuted, fontSize: 13},
    step: {flexDirection: "row", gap: spacing.md},
    stepRail: {alignItems: "center", width: 12},
    stepDot: {width: 12, height: 12, borderRadius: 6, backgroundColor: colors.info, marginTop: 4},
    stepDotFailed: {backgroundColor: colors.danger},
    stepDotSucceeded: {backgroundColor: colors.success},
    stepLine: {flex: 1, width: 2, backgroundColor: colors.border, marginVertical: 2},
    stepBody: {flex: 1, gap: 2, paddingBottom: spacing.md},
    stepTitle: {color: colors.text, fontSize: 15, fontWeight: "700"},
    stepMeta: {color: colors.textMuted, fontSize: 13},
    stepComment: {color: colors.textSecondary, fontSize: 14},
    stepCommentFailed: {color: colors.dangerText},
    commentBox: {marginTop: spacing.sm},
});
