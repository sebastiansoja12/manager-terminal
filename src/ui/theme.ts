import {Platform} from "react-native";
import type {ScanMode} from "../terminal/types";
import type {IconName} from "./Icon";

export const colors = {
    background: "#F5F6F2",
    surface: "#FFFFFF",
    surfaceRaised: "#EEF0EA",
    surfaceHighlight: "#E7EDE2",
    border: "#DEE3DB",
    text: "#1C2822",
    textSecondary: "#46554C",
    textMuted: "#5D6D62",
    textFaint: "#738277",
    primary: "#20382A",
    primaryText: "#FFFFFF",
    accent: "#D9F879",
    accentText: "#203016",
    hero: "#172C22",
    heroMuted: "#BDCEC2",
    success: "#16815D",
    successText: "#116948",
    successSurface: "#E8F6EE",
    warning: "#99600B",
    warningText: "#85510A",
    warningSurface: "#FFF5DE",
    danger: "#D13D4F",
    dangerText: "#B3283B",
    dangerSurface: "#FFF0F2",
    info: "#2175BA",
    infoText: "#155E94",
    infoSurface: "#E9F4FF",
    violet: "#7052CF",
};

export const spacing = {xs: 4, sm: 8, md: 12, lg: 20, xl: 28, xxl: 36};

export const radius = {sm: 8, md: 12, lg: 16, xl: 22, pill: 999};

export const shadows = {
    card: "0 2px 6px rgba(28, 40, 34, 0.025)",
    floating: "0 6px 24px rgba(28, 40, 34, 0.08)",
};

export const fonts = {
    mono: Platform.select({ios: "Menlo", android: "monospace", default: "ui-monospace, Menlo, monospace"}),
};

export const typography = {
    overline: {color: colors.textMuted, fontSize: 12, fontWeight: "700" as const, textTransform: "uppercase" as const, letterSpacing: 0.6},
    code: {fontFamily: fonts.mono, fontVariant: ["tabular-nums" as const]},
};

export type ModeMeta = {mode: ScanMode; label: string; hint: string; icon: IconName; color: string};

export const MODES: ModeMeta[] = [
    {mode: "ACCEPT", label: "Przyjęcie na oddział", hint: "Paczki przyjęte w magazynie — numery śledzenia", icon: "package", color: colors.info},
    {mode: "COLLECT", label: "Odbiór", hint: "Paczki odebrane od klienta — numery śledzenia", icon: "collect", color: colors.info},
    {mode: "OUT_FOR_DELIVERY", label: "Wydanie do doręczenia", hint: "Paczki zapakowane do auta — numery śledzenia", icon: "truck", color: colors.primary},
    {mode: "HANDOVER", label: "Doręczenie", hint: "Wydanie paczki odbiorcy — numery śledzenia, podpis odbiorcy", icon: "handover", color: colors.successText},
    {mode: "PALLET", label: "Paleta", hint: "Skan palety — jeden numer palety", icon: "pallet", color: colors.violet},
    {mode: "PALLET_UNLOAD", label: "Rozładunek", hint: "Rozładunek palety w oddziale docelowym — jeden numer palety", icon: "pallet", color: colors.violet},
    {mode: "RETURN", label: "Zwrot", hint: "Zwrot przesyłek — numery śledzenia i token zwrotu", icon: "return", color: colors.warning},
    {mode: "REJECT", label: "Odmowa", hint: "Odmowa przyjęcia — numery śledzenia i powód", icon: "reject", color: colors.danger},
    {mode: "MISS", label: "Nieobecny", hint: "Nieudane doręczenie — numery śledzenia", icon: "door", color: colors.textMuted},
];

export const modeMeta = (mode: ScanMode) => MODES.find((entry) => entry.mode === mode) || MODES[0];

export const modeLabel = (mode: ScanMode) => MODES.find((entry) => entry.mode === mode)?.label || mode;
