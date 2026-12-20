import * as Application from "expo-application";
import Constants from "expo-constants";
import * as ExpoDevice from "expo-device";
import React, {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState} from "react";
import {AppState, Platform} from "react-native";
import {ApiError, CurrentUser, DeviceAssignmentMode, DeviceHeartbeat, ManagerClient, ManagerDevice, normalizeServerUrl} from "../api/client";
import {formatActivationCode, isDeviceCredentialFault} from "../terminal/activation";
import {createOutboxEntry, isScanQueued, isTransientSendError, outboxAfterSend, OutboxEntry, readOutboxPause, restoreOutboxBatch, RETRY_INTERVAL_MS, retryQueuedEntries} from "../terminal/outbox";
import {canQueueHandover, handoverItemsForSend, HANDOVER_OFFLINE_MESSAGE, heldAfterSend, keepRefusedHandovers, keptHandoverCodes, settleHeldHandover, setHandoverCode as withHandoverCode} from "../terminal/handoverCode";
import {allowedHandoverPlaces, handoverCodeRequired, handoverPlaceOf} from "../terminal/handoverPlace";
import {addReturnPickup as withReturnPickup} from "../terminal/returnPickup";
import type {ReturnPickup} from "../terminal/returnPickup";
import {confirmByScan, refusedWithoutScan, rejectedWithRequest} from "../terminal/identificationMethod";
import {modeIsSingleScan} from "../terminal/soap";
import {deviceUserTypeForRole} from "../terminal/roles";
import type {SupplierConfiguration} from "../terminal/supplierConfiguration";
import type {DeviceInformation, HandoverPlace, HistoryEntry, IdentificationMethod, ScanItem, ScanMode, ScanOptions, TerminalResult} from "../terminal/types";
import {summarizeLocalWork} from "../terminal/day";
import type {LocalWorkSummary} from "../terminal/day";
import {readJson, readSecret, writeJson, writeSecret} from "./storage";

export type RegisteredDevice = {
    deviceId: string;
    version: string | null;
    deviceType: string | null;
    departmentCode: string | null;
    assignmentMode?: DeviceAssignmentMode | null;
};

export type AddScanResult = "added" | "duplicate" | "invalid" | "replaced" | "queued";

export type ConnectionState = "online" | "offline" | "unknown";

export type SendOutcome =
    | {status: "sent"; result: TerminalResult; keptCodes: string[]}
    | {status: "queued"; entry: OutboxEntry};

type PendingScans = Record<ScanMode, ScanItem[]>;

const EMPTY_PENDING: PendingScans = {ACCEPT: [], COLLECT: [], PALLET: [], PALLET_UNLOAD: [], RETURN: [], REJECT: [], MISS: [], HANDOVER: [], OUT_FOR_DELIVERY: []};
const DEFAULT_OPTIONS: ScanOptions = {supplierCode: "", rejectReason: "", returnToken: "", recipientName: "", signature: ""};
export const HISTORY_LIMIT = 50;

const KEYS = {
    serverUrl: "terminal.serverUrl",
    user: "terminal.user",
    device: "terminal.device",
    pairKey: "terminal.pairKey",
    operatorSession: "terminal.operatorSession",
    installationId: "terminal.installationId",
    pending: "terminal.pending",
    history: "terminal.history",
    options: "terminal.options",
    supplierConfiguration: "terminal.supplierConfiguration",
    outbox: "terminal.outbox",
    outboxPaused: "terminal.outboxPaused",
    handoverTokenRequired: "terminal.handoverTokenRequired",
    handoverPlaces: "terminal.handoverPlaces",
    heldHandoverCodes: "terminal.heldHandoverCodes",
    lastMode: "terminal.lastMode",
    cameraPreferred: "terminal.cameraPreferred",
};

export const APP_VERSION = Application.nativeApplicationVersion || Constants.expoConfig?.version || "1.0.0";

const randomInstallationId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

const resolveInstallationId = async (): Promise<string> => {
    const platformId = Platform.OS === "android"
        ? Application.getAndroidId()
        : Platform.OS === "ios" ? await Application.getIosIdForVendorAsync().catch(() => null) : null;
    if (platformId) {
        return `${Platform.OS}-${platformId}`;
    }
    const storedId = await readSecret(KEYS.installationId);
    if (storedId) {
        return storedId;
    }
    const generatedId = `${Platform.OS}-${randomInstallationId()}`;
    await writeSecret(KEYS.installationId, generatedId);
    return generatedId;
};

const HEARTBEAT_INTERVAL_MS = 10 * 60 * 1000;

const deviceHeartbeat = (): DeviceHeartbeat => ({
    version: APP_VERSION,
    manufacturer: ExpoDevice.manufacturer,
    model: ExpoDevice.modelName,
    osName: ExpoDevice.osName,
    osVersion: ExpoDevice.osVersion,
});

type TerminalState = {
    ready: boolean;
    serverUrl: string;
    user: CurrentUser | null;
    device: RegisteredDevice | null;
    pairKey: string | null;
    operatorSessionExpiresAt: string | null;
    updateRequired: boolean;
    client: ManagerClient | null;
    pending: PendingScans;
    history: HistoryEntry[];
    options: ScanOptions;
    supplierConfiguration: SupplierConfiguration | null;
    handoverTokenRequired: boolean;
    handoverPlaces: HandoverPlace[];
    refreshHandoverRequirements: () => void;
    outbox: OutboxEntry[];
    connection: ConnectionState;
    retrying: boolean;
    outboxPaused: boolean;
    outboxPauseSaveError: boolean;
    setOutboxPaused: (paused: boolean) => void;
    lastMode: ScanMode;
    cameraPreferred: boolean;
    activate: (serverUrl: string, activationCode: string) => Promise<void>;
    login: (username: string, password: string) => Promise<void>;
    logout: (requireServerConfirmation?: boolean) => Promise<void>;
    getUnfinishedWork: () => LocalWorkSummary;
    deregister: () => Promise<void>;
    addScan: (mode: ScanMode, rawCode: string, identificationMethod: IdentificationMethod) => AddScanResult;
    addReturnPickup: (pickup: ReturnPickup, token: string) => void;
    setHandoverCode: (code: string, handoverCode: string) => void;
    releaseHandoverSignature: () => void;
    clearRecipientConfirmation: () => void;
    removeScan: (mode: ScanMode, code: string) => void;
    clearScans: (mode: ScanMode) => void;
    setOptions: (options: ScanOptions) => void;
    send: (mode: ScanMode) => Promise<SendOutcome>;
    clearHistory: () => void;
    retryOutbox: (entryId?: string) => Promise<void>;
    restoreOutboxEntry: (entryId: string) => boolean;
    discardOutboxEntry: (entryId: string) => boolean;
    setLastMode: (mode: ScanMode) => void;
    setCameraPreferred: (value: boolean) => void;
    storeSupplierConfiguration: (configuration: SupplierConfiguration) => void;
};

const TerminalContext = createContext<TerminalState | null>(null);

const toRegisteredDevice = (device: ManagerDevice): RegisteredDevice => ({
    deviceId: device.deviceId?.value || "",
    version: device.version?.value || null,
    deviceType: device.deviceType || null,
    departmentCode: device.depotCode?.value || null,
    assignmentMode: device.assignmentMode || null,
});

const scanTime = () => new Date().toISOString();

export function TerminalProvider({children}: {children: React.ReactNode}) {
    const [ready, setReady] = useState(false);
    const [serverUrl, setServerUrl] = useState("");
    const [user, setUser] = useState<CurrentUser | null>(null);
    const [device, setDevice] = useState<RegisteredDevice | null>(null);
    const [pairKey, setPairKey] = useState<string | null>(null);
    const [operatorSessionExpiresAt, setOperatorSessionExpiresAt] = useState<string | null>(null);
    const [updateRequired, setUpdateRequired] = useState(false);
    const [pending, setPending] = useState<PendingScans>(EMPTY_PENDING);
    const [history, setHistory] = useState<HistoryEntry[]>([]);
    const [options, setOptionsState] = useState<ScanOptions>(DEFAULT_OPTIONS);
    const [supplierConfiguration, setSupplierConfiguration] = useState<SupplierConfiguration | null>(null);
    const [handoverTokenRequired, setHandoverTokenRequired] = useState(false);
    const [handoverPlaces, setHandoverPlaces] = useState<HandoverPlace[]>(allowedHandoverPlaces(null));
    const [handoverRequirementsRefresh, setHandoverRequirementsRefresh] = useState(0);
    const [outbox, setOutbox] = useState<OutboxEntry[]>([]);
    const [connection, setConnection] = useState<ConnectionState>("unknown");
    const [retrying, setRetrying] = useState(false);
    const [outboxPaused, setOutboxPausedState] = useState(true);
    const [outboxPauseSaveError, setOutboxPauseSaveError] = useState(false);
    const outboxPausedRef = useRef(true);
    const pauseWrites = useRef(Promise.resolve());
    const pauseVersion = useRef(0);
    const [lastMode, setLastModeState] = useState<ScanMode>("COLLECT");
    const [cameraPreferred, setCameraPreferredState] = useState(false);
    const pendingRef = useRef(pending);
    const outboxRef = useRef(outbox);
    const handoverRequiredRef = useRef(false);
    const optionsRef = useRef(options);
    const heldHandoverRef = useRef<string[]>([]);
    const retryingRef = useRef(false);

    const client = useMemo(() => (serverUrl ? new ManagerClient(serverUrl) : null), [serverUrl]);

    useEffect(() => {
        (async () => {
            const [
                storedUrl, storedUser, storedDevice, storedPairKey, storedSession, storedPending, storedHistory, storedOptions,
                storedConfiguration, storedOutbox, storedLastMode, storedCameraPreferred, storedOutboxPaused, storedHandoverTokenRequired, storedHeldHandoverCodes,
                storedHandoverPlaces,
            ] = await Promise.all([
                readJson<string>(KEYS.serverUrl, ""),
                readJson<CurrentUser | null>(KEYS.user, null),
                readJson<RegisteredDevice | null>(KEYS.device, null),
                readSecret(KEYS.pairKey),
                readJson<string | null>(KEYS.operatorSession, null),
                readJson<PendingScans>(KEYS.pending, EMPTY_PENDING),
                readJson<HistoryEntry[]>(KEYS.history, []),
                readJson<ScanOptions>(KEYS.options, DEFAULT_OPTIONS),
                readJson<SupplierConfiguration | null>(KEYS.supplierConfiguration, null),
                readJson<OutboxEntry[]>(KEYS.outbox, []),
                readJson<ScanMode>(KEYS.lastMode, "COLLECT"),
                readJson<boolean>(KEYS.cameraPreferred, false),
                readJson<unknown>(KEYS.outboxPaused, false, true).then(readOutboxPause)
                    .catch(() => { setOutboxPauseSaveError(true); return true; }),
                readJson<boolean>(KEYS.handoverTokenRequired, false),
                readJson<string[]>(KEYS.heldHandoverCodes, []),
                readJson<HandoverPlace[]>(KEYS.handoverPlaces, allowedHandoverPlaces(null)),
            ]);
            setServerUrl(storedUrl);
            setUser(storedUser);
            setDevice(storedDevice);
            setPairKey(storedPairKey);
            setOperatorSessionExpiresAt(storedSession);
            setPending({...EMPTY_PENDING, ...storedPending});
            setHistory(storedHistory);
            optionsRef.current = {...DEFAULT_OPTIONS, ...storedOptions};
            setOptionsState(optionsRef.current);
            setSupplierConfiguration(storedConfiguration);
            heldHandoverRef.current = Array.isArray(storedHeldHandoverCodes) ? storedHeldHandoverCodes : [];
            handoverRequiredRef.current = storedHandoverTokenRequired === true;
            setHandoverTokenRequired(storedHandoverTokenRequired === true);
            setHandoverPlaces(Array.isArray(storedHandoverPlaces) ? storedHandoverPlaces : allowedHandoverPlaces(null));
            outboxRef.current = storedOutbox;
            setOutbox(storedOutbox);
            setLastModeState(storedLastMode);
            setCameraPreferredState(storedCameraPreferred);
            outboxPausedRef.current = storedOutboxPaused;
            setOutboxPausedState(storedOutboxPaused);
            setReady(true);
        })();
    }, []);

    const setOutboxPaused = useCallback((paused: boolean) => {
        outboxPausedRef.current = paused;
        setOutboxPausedState(paused);
        const version = ++pauseVersion.current;
        pauseWrites.current = pauseWrites.current.then(() => writeJson(KEYS.outboxPaused, paused, true))
            .then(() => { if (version === pauseVersion.current) { setOutboxPauseSaveError(false); } })
            .catch(() => { if (version === pauseVersion.current) { setOutboxPauseSaveError(true); } });
    }, []);

    useEffect(() => {
        pendingRef.current = pending;
        if (ready) {
            writeJson(KEYS.pending, pending);
        }
    }, [pending, ready]);

    const updateOutbox = useCallback((change: (current: OutboxEntry[]) => OutboxEntry[]) => {
        const next = change(outboxRef.current);
        outboxRef.current = next;
        setOutbox(next);
        writeJson(KEYS.outbox, next);
    }, []);

    const recordHistory = useCallback((result: TerminalResult, itemCount: number) => {
        const entry: HistoryEntry = {
            ...result,
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            sentAt: new Date().toISOString(),
            itemCount,
        };
        setHistory((current) => {
            const next = [entry, ...current].slice(0, HISTORY_LIMIT);
            writeJson(KEYS.history, next);
            return next;
        });
    }, []);

    const storeSupplierConfiguration = useCallback((configuration: SupplierConfiguration | null) => {
        setSupplierConfiguration(configuration);
        writeJson(KEYS.supplierConfiguration, configuration);
    }, []);

    const storeHandoverTokenRequired = useCallback((required: boolean | null) => {
        handoverRequiredRef.current = required === true;
        setHandoverTokenRequired(required === true);
        writeJson(KEYS.handoverTokenRequired, required);
    }, []);

    const storeHandoverPlaces = useCallback((places: HandoverPlace[]) => {
        setHandoverPlaces(places);
        writeJson(KEYS.handoverPlaces, places);
    }, []);

    const storeHeldHandover = useCallback((codes: string[]) => {
        heldHandoverRef.current = codes;
        writeJson(KEYS.heldHandoverCodes, codes.length ? codes : null);
    }, []);

    const clearRecipientConfirmation = useCallback(() => {
        const next: ScanOptions = {...optionsRef.current, recipientName: "", signature: "", handoverPlace: "RECIPIENT", handoverNote: ""};
        optionsRef.current = next;
        setOptionsState(next);
        writeJson(KEYS.options, next);
    }, []);

    const settleHeld = useCallback((codes: string[]) => {
        const settled = settleHeldHandover(heldHandoverRef.current, codes);
        if (settled.held !== heldHandoverRef.current) { storeHeldHandover(settled.held); }
        if (settled.release) { clearRecipientConfirmation(); }
    }, [storeHeldHandover, clearRecipientConfirmation]);

    const releaseHandoverSignature = useCallback(() => settleHeld([]), [settleHeld]);

    const storeDevice = useCallback(async (managerDevice: ManagerDevice) => {
        const registeredDevice = toRegisteredDevice(managerDevice);
        setDevice(registeredDevice);
        await writeJson(KEYS.device, registeredDevice);
    }, []);

    const clearOperator = useCallback(async () => {
        setUser(null);
        setOperatorSessionExpiresAt(null);
        storeSupplierConfiguration(null);
        storeHandoverTokenRequired(null);
        settleHeld([]);
        await Promise.all([writeJson(KEYS.user, null), writeJson(KEYS.operatorSession, null)]);
    }, [storeSupplierConfiguration, storeHandoverTokenRequired, settleHeld]);

    const clearRegistration = useCallback(async () => {
        setDevice(null);
        setPairKey(null);
        setUpdateRequired(false);
        await Promise.all([writeJson(KEYS.device, null), writeSecret(KEYS.pairKey, null), clearOperator()]);
    }, [clearOperator]);

    const activate = useCallback(async (url: string, activationCode: string) => {
        const normalizedUrl = normalizeServerUrl(url);
        const activationClient = new ManagerClient(normalizedUrl);
        const response = await activationClient.activateDevice({
            ...deviceHeartbeat(),
            activationCode: formatActivationCode(activationCode),
            installationId: await resolveInstallationId(),
            deviceType: "MOBILE",
            appVersion: APP_VERSION,
        });
        await clearOperator();
        setServerUrl(normalizedUrl);
        setPairKey(response.pairKey);
        await Promise.all([
            writeJson(KEYS.serverUrl, normalizedUrl),
            writeSecret(KEYS.pairKey, response.pairKey),
            storeDevice(response.device),
        ]);
    }, [clearOperator, storeDevice]);

    const login = useCallback(async (username: string, password: string) => {
        if (!client || !pairKey) {
            throw new Error("Urządzenie nie jest aktywowane");
        }
        const currentUser = await client.login(username.trim(), password);
        try {
            const session = await client.startOperatorSession(pairKey);
            await storeDevice(session.device);
            setOperatorSessionExpiresAt(session.sessionExpiresAt);
            await writeJson(KEYS.operatorSession, session.sessionExpiresAt);
        } catch (error) {
            await client.logout();
            if (error instanceof ApiError && isDeviceCredentialFault(error.message)) {
                await clearRegistration();
            }
            throw error;
        }
        setUser(currentUser);
        await writeJson(KEYS.user, currentUser);
    }, [client, pairKey, storeDevice, clearRegistration]);

    useEffect(() => {
        if (!ready || !user || !client) {
            return;
        }
        client.myConfiguration()
            .then(storeSupplierConfiguration)
            .catch((error) => {
                if (error instanceof ApiError && error.status === 404) {
                    storeSupplierConfiguration(null);
                }
            });
    }, [ready, user, client, handoverRequirementsRefresh, storeSupplierConfiguration]);

    useEffect(() => {
        if (!ready || !user || !client) {
            return;
        }
        let cancelled = false;
        client.handoverRequirements()
            .then((requirements) => {
                if (!cancelled) {
                    storeHandoverTokenRequired(requirements.handoverTokenRequired === true);
                    storeHandoverPlaces(allowedHandoverPlaces(requirements));
                }
            })
            .catch(() => undefined);
        return () => { cancelled = true; };
    }, [ready, user, client, handoverRequirementsRefresh, storeHandoverTokenRequired, storeHandoverPlaces]);

    const refreshHandoverRequirements = useCallback(() => setHandoverRequirementsRefresh((value) => value + 1), []);

    const getUnfinishedWork = useCallback(() => summarizeLocalWork(pendingRef.current, outboxRef.current, retryingRef.current), []);

    const endSession = useCallback(async (requireServerConfirmation = false) => {
        if (client && pairKey && user) {
            if (requireServerConfirmation) {
                await client.endOperatorSession(pairKey);
            } else {
                await client.endOperatorSession(pairKey).catch(() => undefined);
            }
        }
        await client?.logout(requireServerConfirmation);
    }, [client, pairKey, user]);

    const logout = useCallback(async (requireServerConfirmation = false) => {
        if (requireServerConfirmation && (!client || !pairKey || !user || !getUnfinishedWork().canFinish)) {
            throw new Error("Nie można zakończyć pracy: sprawdź sesję oraz niewysłane operacje.");
        }
        await endSession(requireServerConfirmation);
        await clearOperator();
    }, [endSession, clearOperator, client, pairKey, user, getUnfinishedWork]);

    const deregister = useCallback(async () => {
        await endSession();
        await clearRegistration();
    }, [endSession, clearRegistration]);

    useEffect(() => {
        if (!ready || !client || !pairKey) {
            return;
        }
        const reportHeartbeat = () => {
            client.heartbeat(pairKey, deviceHeartbeat())
                .then((response) => {
                    setConnection("online");
                    setUpdateRequired(Boolean(response.updateRequired));
                    if (response.operatorSessionExpiresAt) {
                        // The server extends the operator session on every heartbeat of a device in use.
                        setOperatorSessionExpiresAt(response.operatorSessionExpiresAt);
                        writeJson(KEYS.operatorSession, response.operatorSessionExpiresAt);
                    }
                })
                .catch((error) => {
                    if (error instanceof ApiError && error.status === 0) {
                        setConnection("offline");
                    }
                    if (error instanceof ApiError && error.status === 401) {
                        clearRegistration();
                    }
                });
        };
        reportHeartbeat();
        const timer = setInterval(reportHeartbeat, HEARTBEAT_INTERVAL_MS);
        const subscription = AppState.addEventListener("change", (state) => {
            if (state === "active") {
                reportHeartbeat();
            }
        });
        return () => {
            clearInterval(timer);
            subscription.remove();
        };
    }, [ready, client, pairKey, clearRegistration]);

    const addScan = useCallback((mode: ScanMode, rawCode: string, identificationMethod: IdentificationMethod): AddScanResult => {
        const code = rawCode.trim();
        if (!code) {
            return "invalid";
        }
        if (isScanQueued(outboxRef.current, mode, code)) { return "queued"; }
        const current = pendingRef.current[mode];
        if (current.some((item) => item.code === code)) {
            const confirmed = confirmByScan(current, code, identificationMethod);
            if (confirmed === current) {
                return "duplicate";
            }
            pendingRef.current = {...pendingRef.current, [mode]: confirmed};
            setPending(pendingRef.current);
            return "replaced";
        }
        if (mode === "HANDOVER") { settleHeld([...current.map((entry) => entry.code), code]); }
        const item: ScanItem = {code, scannedAt: scanTime(), identificationMethod};
        const single = modeIsSingleScan(mode);
        const next = {...pendingRef.current, [mode]: single ? [item] : [item, ...current]};
        pendingRef.current = next;
        setPending(next);
        return single && current.length ? "replaced" : "added";
    }, [settleHeld]);

    const addReturnPickup = useCallback((pickup: ReturnPickup, token: string) => {
        const current = pendingRef.current.RETURN;
        const updated = withReturnPickup(current, pickup, token, scanTime());
        if (updated === current) {
            return;
        }
        const next = {...pendingRef.current, RETURN: [updated[updated.length - 1], ...current]};
        pendingRef.current = next;
        setPending(next);
    }, []);

    const setHandoverCode = useCallback((code: string, handoverCode: string) => {
        const next = {...pendingRef.current, HANDOVER: withHandoverCode(pendingRef.current.HANDOVER, code, handoverCode)};
        pendingRef.current = next;
        setPending(next);
    }, []);

    const removeScan = useCallback((mode: ScanMode, code: string) => {
        if (mode === "HANDOVER") { settleHeld(pendingRef.current.HANDOVER.filter((item) => item.code !== code).map((item) => item.code)); }
        setPending((current) => ({...current, [mode]: current[mode].filter((item) => item.code !== code)}));
    }, [settleHeld]);

    const clearScans = useCallback((mode: ScanMode) => {
        if (mode === "HANDOVER") { settleHeld([]); }
        setPending((current) => ({...current, [mode]: []}));
    }, [settleHeld]);

    const setOptions = useCallback((next: ScanOptions) => {
        optionsRef.current = next;
        setOptionsState(next);
        writeJson(KEYS.options, next);
    }, []);

    const deviceInformation = useCallback((): DeviceInformation => {
        if (!device || !pairKey) {
            throw new Error("Urządzenie nie jest aktywowane");
        }
        return {
            version: device.version || APP_VERSION,
            deviceId: device.deviceId,
            responsibleUser: user?.username || "",
            departmentCode: device.departmentCode || user?.departmentCode || "",
            pairKey,
            deviceUserType: deviceUserTypeForRole(user?.role),
            deviceType: device.deviceType || "MOBILE",
        };
    }, [device, pairKey, user]);

    const send = useCallback(async (mode: ScanMode): Promise<SendOutcome> => {
        if (!client) {
            throw new Error("Urządzenie nie jest aktywowane");
        }
        const information = deviceInformation();
        const pendingItems = [...pendingRef.current[mode]].reverse();
        if (!pendingItems.length) {
            throw new Error("Brak zeskanowanych kodów");
        }
        const sentOptions = optionsRef.current;
        const codeRequired = handoverCodeRequired(handoverRequiredRef.current, handoverPlaceOf(sentOptions));
        const items = mode === "HANDOVER" ? handoverItemsForSend(pendingItems, codeRequired) : pendingItems;
        const sentCodes = new Set(items.map((item) => item.code));
        const dropSent = () => setPending((current) => ({...current, [mode]: current[mode].filter((item) => !sentCodes.has(item.code))}));
        try {
            const result = await client.sendScans(mode, information, items, sentOptions);
            setConnection("online");
            let keptCodes: string[] = [];
            if (mode === "HANDOVER" && codeRequired) {
                keptCodes = keptHandoverCodes(items, result);
                setPending((current) => ({...current, HANDOVER: keepRefusedHandovers(current.HANDOVER, items, result)}));
            } else {
                const kept = new Set(rejectedWithRequest(items, result).map((item) => item.code));
                // The recipient has already signed, so the signature stays with the shipments to send again.
                if (mode === "HANDOVER") { keptCodes = [...kept]; }
                setPending((current) => ({...current, [mode]: current[mode].filter((item) => !sentCodes.has(item.code) || kept.has(item.code))}));
            }
            storeHeldHandover(heldAfterSend(mode, heldHandoverRef.current, keptCodes));
            recordHistory(result, items.length);
            return {status: "sent", result, keptCodes};
        } catch (error) {
            if (!isTransientSendError(error)) {
                throw error;
            }
            setConnection("offline");
            if (mode === "HANDOVER" && !canQueueHandover(sentOptions, codeRequired)) {
                throw new Error(HANDOVER_OFFLINE_MESSAGE);
            }
            const entry = createOutboxEntry(mode, items, sentOptions, (error as Error).message);
            dropSent();
            storeHeldHandover(heldAfterSend(mode, heldHandoverRef.current, []));
            updateOutbox((current) => [...current, entry]);
            return {status: "queued", entry};
        }
    }, [client, deviceInformation, recordHistory, updateOutbox, storeHeldHandover]);

    const retryOutbox = useCallback(async (entryId?: string, automatic = false) => {
        if (!client || !user || retryingRef.current || automatic && outboxPausedRef.current) {
            return;
        }
        if (entryId) {
            updateOutbox((current) => current.map((entry) => (entry.id === entryId ? {...entry, blocked: false} : entry)));
        }
        const queue = outboxRef.current.filter((entry) => !entry.blocked && (!entryId || entry.id === entryId));
        if (!queue.length) {
            return;
        }
        retryingRef.current = true;
        setRetrying(true);
        try {
            const information = deviceInformation();
            await retryQueuedEntries(queue, {
                shouldPause: () => automatic && outboxPausedRef.current,
                send: (entry) => client.sendScans(entry.mode, information, entry.items, entry.options, true),
                sent: (entry, result) => {
                    setConnection("online");
                    const kept = rejectedWithRequest(entry.items, result);
                    updateOutbox((current) => outboxAfterSend(current, entry, kept, refusedWithoutScan(entry.items, result)));
                    if (entry.mode === "COLLECT" && kept.length) {
                        setPending((current) => ({...current, COLLECT: [
                            ...kept.filter((item) => !current.COLLECT.some((other) => other.code === item.code)), ...current.COLLECT]}));
                    }
                    recordHistory(result, entry.items.length);
                },
                failed: (entry, error, transient, attemptAt) => {
                    updateOutbox((current) => current.map((item) => (item.id === entry.id
                        ? {...item, attempts: item.attempts + 1, lastAttemptAt: attemptAt, lastError: (error as Error).message, blocked: !transient}
                        : item)));
                    if (transient) {
                        setConnection("offline");
                    }
                },
            });
        } catch {
            // Keep any remaining entries when activation or local result handling fails.
        } finally {
            retryingRef.current = false;
            setRetrying(false);
        }
    }, [client, user, deviceInformation, recordHistory, updateOutbox]);

    const restoreOutboxEntry = useCallback((entryId: string) => {
        const entry = outboxRef.current.find((item) => item.id === entryId);
        if (!entry) {
            return false;
        }
        const restored = restoreOutboxBatch(pendingRef.current, entry, retryingRef.current, handoverTokenRequired);
        if (!restored) { return false; }
        storeHeldHandover([]);
        pendingRef.current = restored.pending;
        setPending(restored.pending);
        setOptions(restored.options);
        updateOutbox((current) => current.filter((item) => item.id !== entryId));
        return true;
    }, [updateOutbox, setOptions, storeHeldHandover, handoverTokenRequired]);

    const discardOutboxEntry = useCallback((entryId: string) => {
        if (retryingRef.current) { return false; }
        updateOutbox((current) => current.filter((item) => item.id !== entryId));
        return true;
    }, [updateOutbox]);

    const hasRetryableOutbox = outbox.some((entry) => !entry.blocked);

    useEffect(() => {
        if (!ready || !user || !client || !hasRetryableOutbox || outboxPaused) {
            return;
        }
        void retryOutbox(undefined, true);
        const timer = setInterval(() => { void retryOutbox(undefined, true); }, RETRY_INTERVAL_MS);
        const subscription = AppState.addEventListener("change", (state) => {
            if (state === "active") {
                void retryOutbox(undefined, true);
            }
        });
        return () => {
            clearInterval(timer);
            subscription.remove();
        };
    }, [ready, user, client, hasRetryableOutbox, retryOutbox, outboxPaused]);

    useEffect(() => {
        if (connection === "online" && hasRetryableOutbox && !outboxPaused) {
            void retryOutbox(undefined, true);
        }
    }, [connection, hasRetryableOutbox, retryOutbox, outboxPaused]);

    const setLastMode = useCallback((mode: ScanMode) => {
        setLastModeState(mode);
        writeJson(KEYS.lastMode, mode);
    }, []);

    const setCameraPreferred = useCallback((value: boolean) => {
        setCameraPreferredState(value);
        writeJson(KEYS.cameraPreferred, value);
    }, []);

    const clearHistory = useCallback(() => {
        setHistory([]);
        writeJson(KEYS.history, []);
    }, []);

    const value = useMemo<TerminalState>(() => ({
        ready, serverUrl, user, device, pairKey, operatorSessionExpiresAt, updateRequired, client, pending, history,
        options, supplierConfiguration, handoverTokenRequired, handoverPlaces, refreshHandoverRequirements, outbox, connection, retrying, lastMode, cameraPreferred, activate, login, logout,
        deregister, addScan, addReturnPickup, setHandoverCode, releaseHandoverSignature, clearRecipientConfirmation, removeScan, clearScans, setOptions, send, clearHistory, storeSupplierConfiguration,
        retryOutbox, restoreOutboxEntry, discardOutboxEntry, setLastMode, setCameraPreferred, getUnfinishedWork,
        outboxPaused, outboxPauseSaveError, setOutboxPaused,
    }), [ready, serverUrl, user, device, pairKey, operatorSessionExpiresAt, updateRequired, client, pending, history,
        options, supplierConfiguration, handoverTokenRequired, handoverPlaces, refreshHandoverRequirements, outbox, connection, retrying, lastMode, cameraPreferred, activate, login, logout,
        deregister, addScan, addReturnPickup, setHandoverCode, releaseHandoverSignature, clearRecipientConfirmation, removeScan, clearScans, setOptions, send, clearHistory, storeSupplierConfiguration,
        retryOutbox, restoreOutboxEntry, discardOutboxEntry, setLastMode, setCameraPreferred, getUnfinishedWork,
        outboxPaused, outboxPauseSaveError, setOutboxPaused]);

    return <TerminalContext.Provider value={value}>{children}</TerminalContext.Provider>;
}

export const useTerminal = () => {
    const context = useContext(TerminalContext);
    if (!context) {
        throw new Error("useTerminal must be used within TerminalProvider");
    }
    return context;
};
