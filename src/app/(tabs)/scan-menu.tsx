import {router} from "expo-router";
import React from "react";
import {Pressable, ScrollView, StyleSheet, Text, View} from "react-native";
import {useTerminal} from "../../state/TerminalContext";
import {isWarehouseRole, roleAllowsMode} from "../../terminal/roles";
import type {ScanMode} from "../../terminal/types";
import {Card, IconButton, ScreenHeading, SectionLabel, Tile} from "../../ui/components";
import {Icon} from "../../ui/Icon";
import {colors, modeMeta, radius, spacing} from "../../ui/theme";

const PRIMARY_HINTS: Partial<Record<ScanMode, string>> = {
    ACCEPT: "Przyjmij paczki na oddział",
    OUT_FOR_DELIVERY: "Zapakuj paczki do auta",
    HANDOVER: "Wydaj paczkę odbiorcy",
    COLLECT: "Odbierz paczkę od klienta",
};

const COURIER_PRIMARY_MODES: ScanMode[] = ["OUT_FOR_DELIVERY", "HANDOVER", "COLLECT"];

const WAREHOUSE_PRIMARY_MODES: ScanMode[] = ["ACCEPT", "OUT_FOR_DELIVERY"];

const FAILED_DELIVERY_MODES: ScanMode[] = ["MISS", "REJECT", "RETURN"];

const PALLET_MODES: ScanMode[] = ["PALLET", "PALLET_UNLOAD"];

export default function ScanMenuScreen() {
    const {pending, lastMode, user} = useTerminal();
    const allowed = (modes: ScanMode[]) => modes.filter((mode) => roleAllowsMode(user?.role, mode));
    const primaryModes = allowed(isWarehouseRole(user?.role) ? WAREHOUSE_PRIMARY_MODES : COURIER_PRIMARY_MODES);
    const failedDeliveryModes = allowed(FAILED_DELIVERY_MODES);
    const palletModes = allowed(PALLET_MODES);
    const open = (mode: ScanMode) => router.push({pathname: "/scanner", params: {mode}});
    const renderMode = (mode: ScanMode) => {
        const entry = modeMeta(mode);
        const count = pending[mode].length;
        return <Tile key={mode} icon={entry.icon} title={entry.label} iconColor={entry.color} badge={count ? String(count) : null}
            subtitle={count ? `Robocze kody: ${count}` : entry.hint} onPress={() => open(mode)} style={styles.row}/>;
    };
    return <ScrollView contentContainerStyle={styles.content}>
        <ScreenHeading eyebrow="Terminal" title="Skanuj paczki" subtitle="Wybierz, co rejestrujesz." action={<IconButton icon="history" label="Historia wysyłek" onPress={() => router.push("/history")}/>}/>
        <View style={styles.primaryModes}>{primaryModes.map((mode) => {
            const entry = modeMeta(mode); const count = pending[mode].length;
            return <Pressable key={mode} accessibilityRole="button" accessibilityLabel={`${entry.label}${count ? `, kody do wysłania: ${count}` : ""}`} onPress={() => open(mode)}
                style={({pressed}) => [styles.primaryMode, pressed && {opacity: 0.75}]}>
                <View style={styles.modeIcon}><Icon name={entry.icon} size={30} color={colors.primary}/></View>
                <Text style={styles.modeTitle}>{entry.label}</Text>
                <Text style={styles.modeHint}>{count ? `${count} do wysłania` : PRIMARY_HINTS[mode]}</Text>
                <Icon name="arrowRight" size={19} color={colors.primary}/>
            </Pressable>;
        })}</View>
        {roleAllowsMode(user?.role, lastMode) && pending[lastMode].length ? <Tile icon="scan" title={`Wróć do: ${modeMeta(lastMode).label}`} subtitle={`Kody na liście: ${pending[lastMode].length}`} onPress={() => open(lastMode)}/> : null}
        {failedDeliveryModes.length ? <View style={styles.group}><SectionLabel>Gdy doręczenie się nie uda</SectionLabel><Card style={styles.menu}>{failedDeliveryModes.map(renderMode)}</Card></View> : null}
        {palletModes.length ? <View style={styles.group}><SectionLabel>Praca z paletami</SectionLabel><Card style={styles.menu}>{palletModes.map(renderMode)}</Card></View> : null}
        <Tile icon="search" title="Sprawdź kod bez rejestrowania" subtitle="Odczytaj status i historię paczki" onPress={() => router.push("/shipment-lookup")}/>
    </ScrollView>;
}
const styles = StyleSheet.create({
    content: {padding: spacing.lg, gap: spacing.xl, paddingBottom: spacing.xxl, width: "100%", maxWidth: 760, alignSelf: "center"},
    primaryModes: {flexDirection: "row", flexWrap: "wrap", gap: spacing.md}, primaryMode: {flex: 1, minWidth: 140, padding: spacing.lg, backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, gap: spacing.md},
    modeIcon: {width: 48, height: 48, backgroundColor: colors.accent, borderRadius: radius.md, alignItems: "center", justifyContent: "center"},
    modeTitle: {color: colors.text, fontSize: 19, fontWeight: "700", letterSpacing: -0.4}, modeHint: {color: colors.textMuted, fontSize: 12, lineHeight: 18, minHeight: 36},
    group: {gap: spacing.md}, menu: {padding: 0, gap: 0, overflow: "hidden"}, row: {borderWidth: 0, borderRadius: 0, borderBottomWidth: 1, borderBottomColor: colors.background},
});
