import React, {useMemo} from "react";
import {StyleSheet, Text, View} from "react-native";
import Svg, {Path} from "react-native-svg";
import {readSignaturePreview} from "../terminal/signature";
import {colors, radius, spacing} from "./theme";

export function SignaturePreview({signature}: {signature?: string | null}) {
    const preview = useMemo(() => readSignaturePreview(signature), [signature]);
    if (!preview) { return <Text style={styles.hint}>Podgląd rysunku podpisu jest niedostępny dla tego potwierdzenia.</Text>; }
    return <View style={styles.frame} accessibilityRole="image" accessibilityLabel="Zapisany podpis odbiorcy">
        <Svg width="100%" height={160} viewBox={`0 0 ${preview.width} ${preview.height}`} preserveAspectRatio="xMidYMid meet">
            {preview.paths.map((path, index) => <Path key={index} d={path} fill="none" stroke="#000" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"/>)}
        </Svg>
    </View>;
}
const styles = StyleSheet.create({frame: {backgroundColor: "#FFFFFF", borderRadius: radius.md, padding: spacing.sm}, hint: {color: colors.textMuted, fontSize: 13, lineHeight: 19}});
