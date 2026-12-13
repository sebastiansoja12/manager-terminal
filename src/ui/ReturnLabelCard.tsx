import React from "react";
import {StyleSheet, Text, View} from "react-native";
import type {LabelParty, ReturnPickup} from "../terminal/returnPickup";
import {colors, spacing, typography} from "./theme";
import {Code128Barcode} from "./Code128Barcode";
import {Card, SectionLabel} from "./components";

function Party({title, party}: {title: string; party: LabelParty}) {
    return (
        <View style={styles.party}>
            <Text style={styles.partyTitle}>{title}</Text>
            <Text style={styles.partyText}>{party.name}</Text>
            <Text style={styles.partyText}>{party.street}</Text>
            <Text style={styles.partyText}>{`${party.postalCode} ${party.city} ${party.countryCode}`}</Text>
        </View>
    );
}

export function ReturnLabelCard({pickup}: {pickup: ReturnPickup}) {
    return (
        <Card>
            <SectionLabel>Etykieta zwrotu</SectionLabel>
            <Text style={styles.meta}>Stary numer</Text>
            <Text style={styles.code} selectable>{pickup.originalTrackingNumber}</Text>
            <Text style={styles.meta}>Nowy numer</Text>
            <Text style={styles.code} selectable>{pickup.returnTrackingNumber}</Text>
            <View style={styles.barcode}>
                <Code128Barcode value={pickup.label.barcodeValue} height={90}/>
                <Text style={styles.barcodeText}>{pickup.label.barcodeValue}</Text>
            </View>
            <Party title="Nadawca" party={pickup.label.sender}/>
            <Party title="Odbiorca" party={pickup.label.recipient}/>
        </Card>
    );
}

const styles = StyleSheet.create({
    meta: {color: colors.textMuted, fontSize: 13},
    code: {color: colors.text, fontSize: 18, fontWeight: "700", ...typography.code},
    barcode: {backgroundColor: "#FFFFFF", padding: spacing.md, gap: spacing.xs},
    barcodeText: {color: "#000000", fontSize: 14, textAlign: "center", ...typography.code},
    party: {gap: 2},
    partyTitle: {color: colors.textMuted, fontSize: 13, fontWeight: "700"},
    partyText: {color: colors.text, fontSize: 15},
});
