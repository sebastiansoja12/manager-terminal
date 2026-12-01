import {router} from "expo-router";
import React from "react";
import {Pressable, ScrollView, StyleSheet, Text, View} from "react-native";
import {useTerminal} from "../../state/TerminalContext";
import type {ScanMode} from "../../terminal/types";
import {Card, IconButton, ScreenHeading, SectionLabel, Tile} from "../../ui/components";
import {Icon} from "../../ui/Icon";
import {colors, modeMeta, radius, spacing} from "../../ui/theme";

const PRIMARY_HINTS = {
    OUT_FOR_DELIVERY: "Zapakuj paczki do auta",
    HANDOVER: "Wydaj paczkę odbiorcy",
    COLLECT: "Odbierz paczkę od klienta",
} as const;

export default function ScanMenuScreen() {
    const {pending, lastMode} = useTerminal();
    const open = (mode: ScanMode) => router.push({pathname: "/scanner", params: {mode}});
    const renderMode = (mode: ScanMode) => {
        const entry = modeMeta(mode);
        const count = pending[mode].length;
        return <Tile key={mode} icon={entry.icon} title={entry.label} iconColor={entry.color} badge={count ? String(count) : null}
            subtitle={count ? `Robocze kody: ${count}` : entry.hint} onPress={() => open(mode)} style={styles.row}/>;
    };
    return <ScrollView contentContainerStyle={styles.content}>
        <ScreenHeading eyebrow="Terminal" title="Skanuj paczki" subtitle="Wybierz, co rejestrujesz." action={<IconButton icon="history" label="Historia wysyłek" onPress={() => router.push("/history")}/>}/>
        <View style={styles.primaryModes}>{(["OUT_FOR_DELIVERY", "HANDOVER", "COLLECT"] as const).map((mode) => {
            const entry = modeMeta(mode); const count = pending[mode].length;
            return <Pressable key={mode} accessibilityRole="button" accessibilityLabel={`${entry.label}${count ? `, kody do wysłania: ${count}` : ""}`} onPress={() => open(mode)}
                style={({pressed}) => [styles.primaryMode, pressed && {opacity: 0.75}]}>
                <View style={styles.modeIcon}><Icon name={entry.icon} size={30} color={colors.primary}/></View>
                <Text style={styles.modeTitle}>{entry.label}</Text>
                <Text style={styles.modeHint}>{count ? `${count} do wysłania` : PRIMARY_HINTS[mode]}</Text>
                <Icon name="arrowRight" size={19} color={colors.primary}/>
            </Pressable>;
        })}</View>
        {pending[lastMode].length ? <Tile icon="scan" title={`Wróć do: ${modeMeta(lastMode).label}`} subtitle={`Kody na liście: ${pending[lastMode].length}`} onPress={() => open(lastMode)}/> : null}
        <View style={styles.group}><SectionLabel>Gdy doręczenie się nie uda</SectionLabel><Card style={styles.menu}>{(["MISS", "REJECT", "RETURN"] as const).map(renderMode)}</Card></View>
        <View style={styles.group}><SectionLabel>Praca z paletami</SectionLabel><Card style={styles.menu}>{(["PALLET", "PALLET_UNLOAD"] as const).map(renderMode)}</Card></View>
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
