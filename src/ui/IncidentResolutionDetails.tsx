import React from "react";
import {StyleSheet, Text, View} from "react-native";
import {incidentResolutionSummary} from "../terminal/incidents";
import type {Incident} from "../terminal/incidents";
import {formatDateTime} from "../terminal/shipmentLookup";
import {colors, spacing} from "./theme";

export function IncidentResolutionDetails({incident}: {incident: Incident}) {
    const resolution = incidentResolutionSummary(incident);
    if (!resolution) { return null; }
    return <View style={styles.content}>
        <Text style={styles.text}>Rozwiązanie: {resolution.label}</Text>
        <Text style={styles.hint}>{resolution.resolvedAt ? `Rozwiązano: ${formatDateTime(resolution.resolvedAt)}` : "Nie odczytano daty rozwiązania"}</Text>
    </View>;
}

const styles = StyleSheet.create({content: {gap: spacing.xs}, text: {color: colors.text, fontSize: 14}, hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19}});
