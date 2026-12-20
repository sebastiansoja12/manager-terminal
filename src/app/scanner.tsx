import * as Haptics from "expo-haptics";
import {router, Stack, useLocalSearchParams} from "expo-router";
import React, {useEffect, useRef, useState} from "react";
import {Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {AddScanResult, useTerminal} from "../state/TerminalContext";
import {handoverCodeError, recipientConfirmed} from "../terminal/handoverCode";
import {allowedHandoverPlace, HANDOVER_NOTE_MAX_LENGTH, HANDOVER_PLACE_LABELS, handoverCodeRequired, handoverConfirmationShown, handoverNoteRequired, handoverNoteShown, handoverSignatureRequired} from "../terminal/handoverPlace";
import {EMPTY_ENTRY, entryMethod, trackEntry, unscannedCodes} from "../terminal/identificationMethod";
import {humanMessage} from "../terminal/processes";
import {normalizeReturnToken} from "../terminal/returnPickup";
import type {ReturnPickup} from "../terminal/returnPickup";
import {isDeviceCredentialFault, isOperatorSessionFault} from "../terminal/activation";
import {modeIsDeliveryProcess, modeIsPallet, modeIsSingleScan, TerminalFaultError} from "../terminal/soap";
import {isScanRequired, isSignatureRequired, isSignatureRequiredAsProof} from "../terminal/supplierConfiguration";
import type {IdentificationMethod, ScanMode, TerminalResult} from "../terminal/types";
import {BarcodeCamera} from "../ui/BarcodeCamera";
import {Banner, BannerTone, Button, Card, Chip, Disclosure, Field, IconButton, SectionLabel} from "../ui/components";
import {Icon, IconName} from "../ui/Icon";
import {ReturnLabelCard} from "../ui/ReturnLabelCard";
import {SignaturePad} from "../ui/SignaturePad";
import {colors, MODES, modeLabel, modeMeta, radius, spacing, typography} from "../ui/theme";

const REJECT_REASONS = ["Odbiorca odmówił", "Uszkodzona paczka", "Błędny adres", "Odbiorca nieobecny"];

// The courier settings decide what these operations require, so they are refreshed before and after a rejection.
const SETTINGS_MODES: ScanMode[] = ["HANDOVER", "COLLECT"];

const WEB_KEEP_FOCUS_ON_SUBMIT = Platform.OS === "web" ? {blurOnSubmit: false} : {};
// Hardware scanners in keyboard mode type into the focused field, so Android and web keep the field focused
// after a code is added; only the on-screen keyboard is hidden. iOS cannot focus without the keyboard.
const KEEP_FOCUS_FOR_HARDWARE_SCANNER = Platform.OS !== "ios";

type Feedback = {tone: BannerTone; title: string; description?: string | null};

const scanFeedback: Record<AddScanResult, {tone: BannerTone; title: string}> = {
    added: {tone: "success", title: "Dodano"},
    replaced: {tone: "info", title: "Zastąpiono poprzedni skan"},
    duplicate: {tone: "warning", title: "Już zeskanowano"},
    queued: {tone: "warning", title: "Ten kod czeka już na wysłanie w tym trybie"},
    invalid: {tone: "danger", title: "Nieprawidłowy kod"},
};

const feedbackPalette: Record<BannerTone, {background: string; border: string; badge: string; icon: IconName; iconColor: string; text: string}> = {
    success: {background: colors.successSurface, border: colors.success, badge: colors.success, icon: "check", iconColor: colors.primaryText, text: colors.successText},
    info: {background: colors.infoSurface, border: colors.info, badge: colors.info, icon: "refresh", iconColor: colors.primaryText, text: colors.infoText},
    warning: {background: colors.warningSurface, border: colors.warning, badge: colors.warning, icon: "alert", iconColor: colors.primaryText, text: colors.warningText},
    danger: {background: colors.dangerSurface, border: colors.danger, badge: colors.danger, icon: "close", iconColor: "#FFFFFF", text: colors.dangerText},
};

const haptic = (tone: BannerTone) => {
    if (Platform.OS === "web") {
        return;
    }
    if (tone === "danger") {
        // Two strong pulses for an error, so it can be told apart from a duplicate without looking.
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
        setTimeout(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => undefined), 180);
        return;
    }
    const type = tone === "success" || tone === "info"
        ? Haptics.NotificationFeedbackType.Success
        : Haptics.NotificationFeedbackType.Warning;
    Haptics.notificationAsync(type).catch(() => undefined);
};

const formatTime = (iso: string) => new Date(iso).toLocaleTimeString("pl-PL", {hour: "2-digit", minute: "2-digit", second: "2-digit"});

function ScanFeedback({feedback}: {feedback: Feedback}) {
    const palette = feedbackPalette[feedback.tone];
    return (
        <View accessibilityRole="alert" accessibilityLiveRegion="polite"
              style={[styles.feedback, {backgroundColor: palette.background, borderColor: palette.border}]}>
            <View style={[styles.feedbackBadge, {backgroundColor: palette.badge}]}>
                <Icon name={palette.icon} size={22} color={palette.iconColor} strokeWidth={3}/>
            </View>
            <View style={styles.feedbackText}>
                <Text style={styles.feedbackTitle}>{feedback.title}</Text>
                {feedback.description ? (
                    <Text style={[styles.feedbackDescription, {color: palette.text}]} numberOfLines={3}>{feedback.description}</Text>
                ) : null}
            </View>
        </View>
    );
}

export default function ScannerScreen() {
    const insets = useSafeAreaInsets();
    const {
        pending, options, setOptions, addScan, addReturnPickup, client, device, removeScan, clearScans, send, logout, deregister, supplierConfiguration,
        handoverTokenRequired, handoverPlaces, refreshHandoverRequirements, setHandoverCode, releaseHandoverSignature, clearRecipientConfirmation, setLastMode, cameraPreferred, setCameraPreferred, outbox, outboxPaused,
    } = useTerminal();
    const params = useLocalSearchParams<{mode?: string}>();
    const mode: ScanMode = MODES.find((entry) => entry.mode === params.mode)?.mode || "COLLECT";
    const [code, setCode] = useState("");
    const [feedback, setFeedback] = useState<Feedback | null>(null);
    const [sending, setSending] = useState(false);
    const [result, setResult] = useState<TerminalResult | null>(null);
    const [signatureKey, setSignatureKey] = useState(0);
    const [softKeyboard, setSoftKeyboard] = useState(false);
    const [returnLookup, setReturnLookup] = useState<{scannedCode: string | null} | null>(null);
    const [returnToken, setReturnToken] = useState("");
    const [returnTokenError, setReturnTokenError] = useState<string | null>(null);
    const [lookingUp, setLookingUp] = useState(false);
    const [returnPickup, setReturnPickup] = useState<ReturnPickup | null>(null);
    const [handoverCodeErrorsShown, setHandoverCodeErrorsShown] = useState(false);
    const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
    const codeEntry = useRef(EMPTY_ENTRY);

    const items = pending[mode];
    const meta = modeMeta(mode);
    const deliveryProcess = modeIsDeliveryProcess(mode);
    const scanRequired = isScanRequired(supplierConfiguration, mode);
    const handoverPlace = allowedHandoverPlace(options, handoverPlaces);
    const signatureRequired = mode === "HANDOVER" && handoverSignatureRequired(handoverPlace, isSignatureRequired(supplierConfiguration));
    const signatureRequiredAsProof = mode === "HANDOVER" && handoverPlace === "RECIPIENT"
        && isSignatureRequiredAsProof(supplierConfiguration, handoverTokenRequired);
    const queuedForMode = outbox.filter((entry) => entry.mode === mode).reduce((total, entry) => total + entry.items.length, 0);

    const handoverCodeField = mode === "HANDOVER" && handoverCodeRequired(handoverTokenRequired, handoverPlace);

    // A place the operator stopped allowing is not kept, so the courier never sends a handover the system refuses.
    useEffect(() => {
        if (mode === "HANDOVER" && (options.handoverPlace ?? "RECIPIENT") !== handoverPlace) {
            setOptions({...options, handoverPlace});
        }
    }, [mode, options, handoverPlace, setOptions]);

    useEffect(() => {
        setLastMode(mode);
    }, [mode, setLastMode]);

    useEffect(() => {
        if (SETTINGS_MODES.includes(mode)) {
            refreshHandoverRequirements();
        }
    }, [mode, refreshHandoverRequirements]);

    // The system can close the keyboard without the button; the next code then comes from a scanner.
    useEffect(() => {
        const subscription = Keyboard.addListener("keyboardDidHide", () => setSoftKeyboard(false));
        return () => subscription.remove();
    }, []);

    // A code typed by hand, on the screen or on a physical keyboard, must not be sent as scanned.
    const changeCode = (value: string) => {
        codeEntry.current = trackEntry(codeEntry.current, value, softKeyboard);
        setCode(value);
    };

    const switchMode = (next: ScanMode) => {
        if (next === mode) {
            return;
        }
        router.setParams({mode: next});
        setFeedback(null);
        setResult(null);
        changeCode("");
        hideKeyboard();
        setReturnLookup(null);
        setReturnPickup(null);
        setHandoverCodeErrorsShown(false);
        releaseHandoverSignature();
        setSignatureKey((value) => value + 1);
    };

    const openReturnLookup = (scannedCode: string | null) => {
        setReturnLookup({scannedCode});
        setReturnToken("");
        setReturnTokenError(null);
        setReturnPickup(null);
        setResult(null);
        setFeedback(null);
    };

    const cancelReturnLookup = () => {
        setReturnLookup(null);
        setReturnToken("");
        setReturnTokenError(null);
    };

    const findReturn = async () => {
        if (!returnLookup) {
            return;
        }
        const token = normalizeReturnToken(returnToken);
        if (!token) {
            setReturnTokenError("Token zwrotu musi mieć 6 cyfr.");
            return;
        }
        if (!client || !device) {
            setFeedback({tone: "danger", title: "Nie znaleziono zwrotu", description: "Urządzenie nie jest aktywowane"});
            haptic("danger");
            return;
        }
        setReturnTokenError(null);
        setLookingUp(true);
        try {
            const pickup = await client.lookupReturnPickup(returnLookup.scannedCode, token, device.deviceId);
            addReturnPickup(pickup, token);
            setReturnPickup(pickup);
            setReturnLookup(null);
            setReturnToken("");
            setFeedback({tone: "success", title: "Dodano", description: `${pickup.originalTrackingNumber} → ${pickup.returnTrackingNumber}`});
            haptic("success");
        } catch (exception) {
            setFeedback({tone: "danger", title: "Nie znaleziono zwrotu", description: (exception as Error).message});
            haptic("danger");
        } finally {
            setLookingUp(false);
        }
    };

    const handleCode = (value: string, method: IdentificationMethod) => {
        if (mode === "RETURN") {
            const scanned = value.trim();
            if (scanned) {
                openReturnLookup(scanned);
            }
            return;
        }
        const outcome = addScan(mode, value, method);
        const base = scanFeedback[outcome];
        const description = value.trim() || "(pusty kod)";
        setFeedback({...base, description});
        haptic(base.tone);
        setResult(null);
    };

    const hideKeyboard = () => {
        setSoftKeyboard(false);
        Keyboard.dismiss();
        if (KEEP_FOCUS_FOR_HARDWARE_SCANNER) {
            setTimeout(() => inputRef.current?.focus(), 0);
        } else {
            inputRef.current?.blur();
        }
    };

    const showKeyboard = () => {
        setCameraPreferred(false);
        setSoftKeyboard(true);
        // The field may already be focused without the keyboard; refocusing makes the keyboard appear.
        inputRef.current?.blur();
        setTimeout(() => inputRef.current?.focus(), 50);
    };

    const submitInput = () => {
        handleCode(code, entryMethod(codeEntry.current));
        changeCode("");
        hideKeyboard();
    };

    const handleCameraScan = (value: string) => {
        handleCode(value, "SCANNED");
        setCameraPreferred(false);
        hideKeyboard();
    };

    const validationError = (): string | null => {
        if (!items.length) {
            return "Lista jest pusta — zeskanuj co najmniej jeden kod.";
        }
        const unscanned = scanRequired && SETTINGS_MODES.includes(mode) ? unscannedCodes(items) : [];
        if (unscanned.length) {
            return `Wymagane skanowanie — zeskanuj: ${unscanned.join(", ")}.`;
        }
        if (mode === "REJECT" && !options.rejectReason.trim()) {
            return "Podaj powód odmowy.";
        }
        if (mode === "RETURN" && items.some((item) => !item.returnToken)) {
            return "Podaj token zwrotu dla każdej paczki.";
        }
        if (handoverCodeField && items.some((item) => handoverCodeError(item.handoverCode ?? "", recipientConfirmed(options)))) {
            return "Uzupełnij lub popraw kod doręczenia przy zaznaczonych przesyłkach.";
        }
        if (mode === "HANDOVER" && handoverNoteRequired(handoverPlace) && !options.handoverNote?.trim()) {
            return "Opisz, gdzie zostawiono przesyłkę, żeby odbiorca mógł ją znaleźć.";
        }
        if (signatureRequired && !options.signature) {
            return handoverPlace === "NEIGHBOUR"
                ? "Wymagany jest podpis sąsiada, który odbiera przesyłkę."
                : "Wymagany jest podpis odbiorcy — włączono to w Twoich ustawieniach.";
        }
        if (signatureRequiredAsProof && !options.signature) {
            return "Wymagane jest potwierdzenie doręczenia — pobierz podpis odbiorcy.";
        }
        if (mode === "HANDOVER" && options.signature && !options.recipientName.trim()) {
            return "Podaj imię i nazwisko osoby podpisującej.";
        }
        return null;
    };

    const resetSignature = () => {
        if (mode === "HANDOVER") {
            clearRecipientConfirmation();
            setSignatureKey((value) => value + 1);
        }
    };

    const submit = async () => {
        const error = validationError();
        if (error) {
            setHandoverCodeErrorsShown(handoverCodeField && items.some((item) => handoverCodeError(item.handoverCode ?? "", recipientConfirmed(options))));
            setFeedback({tone: "warning", title: "Nie można wysłać", description: error});
            haptic("warning");
            return;
        }
        setSending(true);
        setFeedback({tone: "info", title: "Wysyłanie do systemu…", description: `${items.length} szt.`});
        try {
            const outcome = await send(mode);
            const kept = outcome.status === "sent" ? outcome.keptCodes : [];
            if (!kept.length) {
                resetSignature();
            }
            setReturnPickup(null);
            if (outcome.status === "queued") {
                setResult(null);
                setFeedback({
                    tone: "warning",
                    title: "Brak połączenia — zapisano w kolejce",
                    description: outboxPaused ? `${outcome.entry.items.length} szt. czeka na ręczne ponowienie lub wznowienie automatycznej wysyłki.`
                        : `${outcome.entry.items.length} szt. wyślemy automatycznie, gdy wróci sieć.`,
                });
                haptic("warning");
                return;
            }
            const response = outcome.result;
            setResult(response);
            if (SETTINGS_MODES.includes(mode) && !response.success) {
                refreshHandoverRequirements();
            }
            const partial = !response.success && response.details.some((detail) => detail.success);
            const tone: BannerTone = response.success ? "success" : partial ? "warning" : "danger";
            setFeedback({
                tone,
                title: response.success ? "Wysłano pomyślnie" : partial ? "Wysłano częściowo" : "System odrzucił zgłoszenie",
                description: response.processId ? `Proces ${response.processId}` : null,
            });
            haptic(tone);
        } catch (exception) {
            const message = (exception as Error).message;
            setFeedback({
                tone: "danger",
                title: exception instanceof TerminalFaultError ? "Błąd systemu" : "Błąd wysyłki",
                description: `${message.replace(/\.$/, "")}. Kody pozostały na liście.`,
            });
            haptic("danger");
            if (isDeviceCredentialFault(message)) {
                await deregister();
                router.replace("/activate");
            } else if (isOperatorSessionFault(message)) {
                await logout();
                router.replace("/login");
            }
        } finally {
            setHandoverCodeErrorsShown(false);
            setSending(false);
        }
    };

    const fieldLabel = modeIsPallet(mode) ? "Numer palety" : "Numer śledzenia";

    return (
        <View style={styles.root}>
            <Stack.Screen options={{
                title: modeLabel(mode),
                headerRight: () => (
                    <Pressable accessibilityRole="button" accessibilityLabel="Historia wysyłek" onPress={() => router.push("/history")} hitSlop={10}>
                        <Icon name="history" size={22} color={colors.primary}/>
                    </Pressable>
                ),
            }}/>
            <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
                <Disclosure title="Zmień operację" hint={`Teraz: ${meta.label}`}>
                <View style={styles.modeChoices}>
                    {MODES.map((entry) => {
                        const count = pending[entry.mode].length;
                        return (
                            <Chip
                                key={entry.mode}
                                label={count ? `${entry.label} · ${count}` : entry.label}
                                icon={entry.icon}
                                iconColor={entry.color}
                                selected={entry.mode === mode}
                                onPress={() => switchMode(entry.mode)}
                            />
                        );
                    })}
                </View>
                </Disclosure>

                {cameraPreferred ? <BarcodeCamera height={240} onScan={handleCameraScan}/> : null}
                {queuedForMode ? <Button label="Sprawdź kody oczekujące w kolejce" icon="history" variant="secondary"
                    onPress={() => router.push({pathname: "/history", params: {queued: "1"}})}/> : null}

                {feedback ? <ScanFeedback feedback={feedback}/> : (
                    <Text style={styles.hint}>{meta.hint}</Text>
                )}

                {mode === "MISS" ? (
                    <Chip label="Punkty odbioru w okolicy" icon="mapPin" iconColor={colors.primary}
                          onPress={() => router.push("/pickup-points")}/>
                ) : null}

                <View style={styles.scanRow}>
                    <View style={styles.scanInput}>
                        <Field
                            label={fieldLabel}
                            hideLabel
                            icon="keyboard"
                            inputRef={inputRef}
                            value={code}
                            onChangeText={changeCode}
                            onSubmitEditing={submitInput}
                            submitBehavior="submit"
                            {...WEB_KEEP_FOCUS_ON_SUBMIT}
                            returnKeyType="done"
                            placeholder={fieldLabel}
                            showSoftInputOnFocus={softKeyboard}
                        />
                    </View>
                    {!scanRequired && (softKeyboard || code) ? (
                        <Button label="Dodaj" variant="secondary" onPress={submitInput} disabled={!code.trim()} style={styles.addButton}/>
                    ) : null}
                    {scanRequired ? null : (
                        <IconButton
                            icon="keyboard"
                            label={softKeyboard ? "Schowaj klawiaturę" : "Wpisz kod ręcznie"}
                            tone={softKeyboard ? "primary" : "neutral"}
                            size={50}
                            onPress={softKeyboard ? hideKeyboard : showKeyboard}
                        />
                    )}
                    {softKeyboard && !scanRequired ? null : (
                        <IconButton
                            icon="camera"
                            label={cameraPreferred ? "Wyłącz aparat" : "Skanuj aparatem"}
                            tone={cameraPreferred ? "primary" : "neutral"}
                            size={50}
                            onPress={() => {
                                Keyboard.dismiss();
                                setCameraPreferred(!cameraPreferred);
                            }}
                        />
                    )}
                </View>
                {scanRequired ? (
                    <Text style={styles.scanRequired}>Wymagane skanowanie — ręczne dodawanie kodów jest wyłączone w Twoich ustawieniach.</Text>
                ) : null}

                {mode === "RETURN" ? (
                    <Button label="Wpisz token bez skanu" variant="secondary" icon="keyboard" onPress={() => openReturnLookup(null)}/>
                ) : null}

                {mode === "RETURN" && returnLookup ? (
                    <Card>
                        {returnLookup.scannedCode ? <Text style={styles.itemCode} selectable>{returnLookup.scannedCode}</Text> : null}
                        <Field label="Token zwrotu" value={returnToken} onChangeText={setReturnToken}
                               keyboardType="number-pad" placeholder="6 cyfr" onSubmitEditing={findReturn} autoFocus/>
                        {returnTokenError ? <Text style={styles.tokenError} accessibilityRole="alert">{returnTokenError}</Text> : null}
                        <Button label="Znajdź zwrot" onPress={findReturn} loading={lookingUp}/>
                        <Button label="Anuluj" variant="ghost" onPress={cancelReturnLookup} disabled={lookingUp}/>
                    </Card>
                ) : null}

                {mode === "RETURN" && returnPickup ? <ReturnLabelCard pickup={returnPickup}/> : null}

                {deliveryProcess ? (
                    <Card>
                        <Field
                            label="Kod dostawcy (opcjonalnie)"
                            value={options.supplierCode}
                            onChangeText={(supplierCode) => setOptions({...options, supplierCode})}
                            placeholder="np. SUP-01"
                            autoCapitalize="characters"
                        />
                        {mode === "REJECT" ? (
                            <>
                                <SectionLabel>Powód odmowy</SectionLabel>
                                <View style={styles.reasons}>
                                    {REJECT_REASONS.map((reason) => (
                                        <Chip key={reason} label={reason} selected={options.rejectReason === reason}
                                              onPress={() => setOptions({...options, rejectReason: reason})}/>
                                    ))}
                                </View>
                                <Field label="Inny powód" hideLabel value={options.rejectReason} placeholder="Wpisz inny powód"
                                       onChangeText={(rejectReason) => setOptions({...options, rejectReason})}/>
                            </>
                        ) : null}
                    </Card>
                ) : null}

                {mode === "HANDOVER" ? (
                    <Card>
                        {handoverPlaces.length > 1 ? (
                            <>
                                <SectionLabel>Miejsce wydania</SectionLabel>
                                <View style={styles.reasons}>
                                    {handoverPlaces.map((place) => (
                                        <Chip key={place} label={HANDOVER_PLACE_LABELS[place]} selected={handoverPlace === place}
                                              onPress={() => {
                                                  // Nobody signs for a safe place, so an earlier signature is not sent with it.
                                                  setOptions(place === "SAFE_PLACE"
                                                      ? {...options, handoverPlace: place, recipientName: "", signature: ""}
                                                      : {...options, handoverPlace: place});
                                                  if (place === "SAFE_PLACE") { setSignatureKey((value) => value + 1); }
                                              }}/>
                                    ))}
                                </View>
                            </>
                        ) : null}
                        {handoverConfirmationShown(handoverPlace) ? (
                            <>
                                <Field
                                    label={`${handoverPlace === "NEIGHBOUR" ? "Sąsiad" : "Odbiorca"}${options.signature || handoverPlace === "NEIGHBOUR" ? " *" : " (opcjonalnie)"}`}
                                    icon="user"
                                    value={options.recipientName}
                                    onChangeText={(recipientName) => setOptions({...options, recipientName})}
                                    placeholder={handoverPlace === "NEIGHBOUR" ? "Imię i nazwisko sąsiada" : "Imię i nazwisko osoby odbierającej"}
                                    autoCapitalize="words"
                                />
                                <SignaturePad
                                    key={signatureKey}
                                    value={options.signature}
                                    required={signatureRequired || signatureRequiredAsProof}
                                    onChange={(signature) => setOptions({...options, signature})}
                                />
                            </>
                        ) : (
                            <Text style={styles.itemMeta}>Przesyłka zostaje w bezpiecznym miejscu — bez podpisu i kodu doręczenia.</Text>
                        )}
                        {handoverNoteShown(handoverPlace) ? (
                            <Field
                                label={handoverNoteRequired(handoverPlace) ? "Gdzie zostawiono przesyłkę *" : "Notatka dla odbiorcy (opcjonalnie)"}
                                icon="mapPin"
                                value={options.handoverNote ?? ""}
                                onChangeText={(handoverNote) => setOptions({...options, handoverNote})}
                                placeholder={handoverNoteRequired(handoverPlace) ? "np. za furtką, w skrzynce na paczki" : "np. sąsiad spod nr 5"}
                                maxLength={HANDOVER_NOTE_MAX_LENGTH}
                            />
                        ) : null}
                    </Card>
                ) : null}

                {result && (result.details.length || result.summary) ? (
                    <Card>
                        <SectionLabel>{`Odpowiedź systemu — ${modeLabel(result.mode)}`}</SectionLabel>
                        {result.summary ? <Text style={styles.itemMeta}>{result.summary}</Text> : null}
                        {result.details.map((detail, index) => (
                            <View key={`${detail.code}-${index}`} style={styles.resultRow}>
                                <Icon name={detail.success ? "check" : "close"} size={18}
                                      color={detail.success ? colors.successText : colors.dangerText} strokeWidth={3}/>
                                <View style={styles.flex}>
                                    <Text style={styles.itemCode}>{detail.code || "—"}</Text>
                                    {detail.message ? <Text style={styles.itemMeta}>{humanMessage(detail.message)}</Text> : null}
                                </View>
                            </View>
                        ))}
                    </Card>
                ) : null}

                {queuedForMode ? (
                    <Banner tone="warning" icon="wifiOff" title={`${queuedForMode} szt. czeka w kolejce offline`}
                            description={outboxPaused ? "Automatyczne ponawianie jest wstrzymane. Sprawdź kolejkę w historii." : "Wyślą się same po odzyskaniu połączenia."}
                            action={{label: "Pokaż", onPress: () => router.push("/history")}}/>
                ) : null}

                <View style={styles.listHeader}>
                    <Text style={styles.sectionTitle}>
                        {modeIsSingleScan(mode) ? "Zeskanowana paleta" : "Do wysłania "}
                        {modeIsSingleScan(mode) ? null : <Text style={styles.count}>{items.length}</Text>}
                    </Text>
                    {items.length ? <Button label="Wyczyść" variant="ghost" onPress={() => {
                        clearScans(mode);
                        setReturnPickup(null);
                    }}/> : null}
                </View>
                {!items.length ? (
                    <View style={styles.emptyBox}>
                        <Icon name={meta.icon} size={28} color={colors.textFaint}/>
                        <Text style={styles.empty}>Brak zeskanowanych kodów</Text>
                    </View>
                ) : (
                    <View style={styles.list}>
                        {items.map((item, index) => {
                            const codeError = handoverCodeError(item.handoverCode ?? "", recipientConfirmed(options));
                            return (
                            <View key={item.code} style={[styles.item, index === 0 && styles.itemLatest, index > 0 && styles.itemDivider]}>
                                <View style={[styles.itemDot, index === 0 && {backgroundColor: colors.success}]}/>
                                <View style={styles.flex}>
                                    <Text style={styles.itemCode} selectable>{mode === "RETURN" && item.originalCode ? `${item.originalCode} → ${item.code}` : item.code}</Text>
                                    <Text style={styles.itemMeta}>{formatTime(item.scannedAt)}</Text>
                                    {handoverCodeField ? (
                                        <>
                                            <Field label="Kod doręczenia *" value={item.handoverCode ?? ""} onChangeText={(value) => setHandoverCode(item.code, value)}
                                                   keyboardType="number-pad" maxLength={6} placeholder="6 cyfr"/>
                                            {handoverCodeErrorsShown && codeError
                                                ? <Text style={styles.tokenError} accessibilityRole="alert">{codeError}</Text> : null}
                                        </>
                                    ) : null}
                                </View>
                                <IconButton icon="trash" label={`Usuń ${item.code}`} tone="danger" size={40}
                                            onPress={() => {
                                                removeScan(mode, item.code);
                                                if (returnPickup?.returnTrackingNumber === item.code) {
                                                    setReturnPickup(null);
                                                }
                                            }}/>
                            </View>
                            );
                        })}
                    </View>
                )}
            </ScrollView>

            <View style={[styles.bottomBar, {paddingBottom: Math.max(insets.bottom, spacing.md)}]}>
                <Button
                    label={`${mode === "HANDOVER" ? "Wydaj i wyślij" : "Rejestruj"}${items.length ? ` (${items.length})` : ""}`}
                    icon="upload"
                    onPress={submit}
                    loading={sending}
                    disabled={!items.length}
                    large
                />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1, backgroundColor: colors.background},
    content: {padding: spacing.lg, paddingTop: spacing.sm, gap: spacing.md, paddingBottom: spacing.xl},
    flex: {flex: 1},
    modeChoices: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    modesScroll: {marginHorizontal: -spacing.lg, flexGrow: 0},
    modes: {gap: spacing.sm, paddingHorizontal: spacing.lg},
    hint: {color: colors.textMuted, fontSize: 13},
    feedback: {flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md, borderRadius: radius.lg, borderWidth: 1},
    feedbackBadge: {width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center"},
    feedbackText: {flex: 1, gap: 2},
    feedbackTitle: {color: colors.text, fontSize: 17, fontWeight: "800"},
    feedbackDescription: {fontSize: 14, fontWeight: "600", ...typography.code},
    tokenError: {color: colors.dangerText, fontSize: 13, fontWeight: "600"},
    scanRequired: {color: colors.warning, fontSize: 13, fontWeight: "600"},
    scanRow: {flexDirection: "row", alignItems: "center", gap: spacing.sm},
    scanInput: {flex: 1},
    addButton: {minWidth: 76, minHeight: 50},
    reasons: {flexDirection: "row", flexWrap: "wrap", gap: spacing.sm},
    sectionTitle: {color: colors.text, fontSize: 17, fontWeight: "800"},
    count: {color: colors.primary},
    listHeader: {flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: spacing.xs},
    emptyBox: {
        alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl, borderRadius: radius.lg,
        borderWidth: 1, borderStyle: "dashed", borderColor: colors.border,
    },
    empty: {color: colors.textMuted, fontSize: 14},
    list: {borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: "hidden"},
    item: {flexDirection: "row", alignItems: "center", gap: spacing.md, paddingLeft: spacing.lg, paddingRight: spacing.xs, paddingVertical: spacing.sm},
    itemLatest: {backgroundColor: colors.surfaceHighlight},
    itemDivider: {borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border},
    itemDot: {width: 8, height: 8, borderRadius: 4, backgroundColor: colors.textFaint},
    itemCode: {color: colors.text, fontSize: 16, fontWeight: "600", ...typography.code},
    itemMeta: {color: colors.textMuted, fontSize: 13},
    resultRow: {flexDirection: "row", gap: spacing.sm, alignItems: "flex-start"},
    bottomBar: {
        paddingHorizontal: spacing.lg,
        paddingTop: spacing.md,
        backgroundColor: colors.surface,
        borderTopWidth: 1,
        borderTopColor: colors.border,
    },
});
