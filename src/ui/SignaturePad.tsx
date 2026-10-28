import React, {useRef, useState} from "react";
import {GestureResponderEvent, LayoutChangeEvent, Modal, Platform, Pressable, StyleSheet, Text, View} from "react-native";
import Svg, {Path} from "react-native-svg";
import {Button, IconButton} from "./components";
import {Icon} from "./Icon";
import {colors, radius, spacing, typography} from "./theme";

const CANVAS_HEIGHT = 240;
const PREVIEW_HEIGHT = 112;
const STROKE_WIDTH = 3;

type Point = {x: number; y: number};
type Size = {width: number; height: number};

const round = (value: number) => Math.round(value * 10) / 10;

const strokePath = (stroke: Point[]) => stroke
    .map((point, index) => `${index ? "L" : "M"}${round(point.x)} ${round(point.y)}`)
    .join(" ");

const drawablePath = (stroke: Point[]) => strokePath(stroke.length === 1 ? [stroke[0], stroke[0]] : stroke);

export const signatureSvg = (strokes: Point[][], width: number, height: number) => (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.round(width)} ${Math.round(height)}">`
    + strokes
        .filter((stroke) => stroke.length)
        .map((stroke) => `<path d="${drawablePath(stroke)}" fill="none" stroke="#000" stroke-width="${STROKE_WIDTH}" stroke-linecap="round" stroke-linejoin="round"/>`)
        .join("")
    + `</svg>`
);

function SignatureStrokes({strokes}: {strokes: Point[][]}) {
    return (
        <>
            {strokes.map((stroke, index) => (
                <Path
                    key={index}
                    d={drawablePath(stroke)}
                    fill="none"
                    stroke={colors.text}
                    strokeWidth={STROKE_WIDTH}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            ))}
        </>
    );
}

type SignatureDialogProps = {
    visible: boolean;
    required?: boolean;
    onCancel: () => void;
    onConfirm: (strokes: Point[][], size: Size) => void;
};

function SignatureDialog({visible, required, onCancel, onConfirm}: SignatureDialogProps) {
    const [strokes, setStrokes] = useState<Point[][]>([]);
    const strokesRef = useRef<Point[][]>([]);
    const sizeRef = useRef<Size>({width: 0, height: CANVAS_HEIGHT});

    const update = (next: Point[][]) => {
        strokesRef.current = next;
        setStrokes(next);
    };

    const point = (event: GestureResponderEvent): Point => ({
        x: Math.min(Math.max(event.nativeEvent.locationX, 0), sizeRef.current.width),
        y: Math.min(Math.max(event.nativeEvent.locationY, 0), sizeRef.current.height),
    });

    const startStroke = (event: GestureResponderEvent) => {
        update([...strokesRef.current, [point(event)]]);
    };

    const extendStroke = (event: GestureResponderEvent) => {
        const current = strokesRef.current;
        const last = current[current.length - 1] || [];
        update([...current.slice(0, -1), [...last, point(event)]]);
    };

    const onLayout = (event: LayoutChangeEvent) => {
        sizeRef.current = {width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height};
    };

    // Every opening starts with an empty canvas; a confirmed signature lives in the field preview.
    const onShow = () => update([]);

    return (
        <Modal visible={visible} transparent animationType="fade" onShow={onShow} onRequestClose={onCancel} statusBarTranslucent>
            <View style={styles.backdrop}>
                <Pressable style={StyleSheet.absoluteFill} onPress={onCancel} accessibilityLabel="Zamknij podpis"/>
                <View style={styles.dialog}>
                    <View style={styles.dialogHeader}>
                        <View style={styles.dialogTitleIcon}>
                            <Icon name="handover" size={18} color={colors.primary}/>
                        </View>
                        <View style={styles.dialogTitles}>
                            <Text style={styles.dialogTitle}>Podpis odbiorcy{required ? " *" : ""}</Text>
                            <Text style={styles.dialogSubtitle}>Poproś klienta o podpis palcem w polu poniżej</Text>
                        </View>
                    </View>

                    <View
                        style={styles.canvas}
                        onLayout={onLayout}
                        onStartShouldSetResponder={() => true}
                        onMoveShouldSetResponder={() => true}
                        onResponderTerminationRequest={() => false}
                        onResponderGrant={startStroke}
                        onResponderMove={extendStroke}
                    >
                        <View style={styles.baseline} pointerEvents="none">
                            <Icon name="close" size={14} color={colors.textFaint}/>
                            <View style={styles.baselineLine}/>
                        </View>
                        <Svg width="100%" height="100%" pointerEvents="none">
                            <SignatureStrokes strokes={strokes}/>
                        </Svg>
                        {strokes.length ? (
                            <IconButton icon="trash" label="Wyczyść podpis" size={38} onPress={() => update([])} style={styles.clearButton}/>
                        ) : (
                            <Text style={styles.canvasHint} pointerEvents="none">Podpisz się tutaj</Text>
                        )}
                    </View>

                    <View style={styles.dialogActions}>
                        <Button label="Anuluj" variant="secondary" onPress={onCancel} style={styles.dialogAction}/>
                        <Button
                            label="Zatwierdź"
                            icon="check"
                            onPress={() => onConfirm(strokesRef.current, sizeRef.current)}
                            disabled={!strokes.length}
                            style={styles.dialogAction}
                        />
                    </View>
                </View>
            </View>
        </Modal>
    );
}

type Props = {
    onChange: (svg: string) => void;
    required?: boolean;
};

export function SignaturePad({onChange, required}: Props) {
    const [dialogOpen, setDialogOpen] = useState(false);
    const [signature, setSignature] = useState<{strokes: Point[][]; size: Size} | null>(null);

    const confirm = (strokes: Point[][], size: Size) => {
        setSignature({strokes, size});
        setDialogOpen(false);
        onChange(signatureSvg(strokes, size.width, size.height));
    };

    const clear = () => {
        setSignature(null);
        onChange("");
    };

    return (
        <View style={styles.root}>
            <View style={styles.header}>
                <Text style={styles.label}>Podpis odbiorcy{required ? " *" : ""}</Text>
                {signature ? <Button label="Usuń" variant="ghost" onPress={clear}/> : null}
            </View>

            <Pressable
                accessibilityRole="button"
                accessibilityLabel={signature ? "Zmień podpis odbiorcy" : "Złóż podpis odbiorcy"}
                onPress={() => setDialogOpen(true)}
                style={({pressed}) => [styles.field, signature ? styles.fieldSigned : null, pressed && styles.fieldPressed]}
            >
                {signature ? (
                    <>
                        <Svg
                            width="100%"
                            height="100%"
                            viewBox={`0 0 ${Math.round(signature.size.width)} ${Math.round(signature.size.height)}`}
                            preserveAspectRatio="xMidYMid meet"
                            pointerEvents="none"
                        >
                            <SignatureStrokes strokes={signature.strokes}/>
                        </Svg>
                        <View style={styles.signedBadge} pointerEvents="none">
                            <Icon name="check" size={13} color={colors.successText} strokeWidth={2.6}/>
                            <Text style={styles.signedBadgeText}>Podpisano · dotknij, aby zmienić</Text>
                        </View>
                    </>
                ) : (
                    <View style={styles.fieldEmpty} pointerEvents="none">
                        <View style={styles.fieldIcon}>
                            <Icon name="handover" size={22} color={colors.primary}/>
                        </View>
                        <Text style={styles.fieldTitle}>Dotknij, aby złożyć podpis</Text>
                        <Text style={styles.fieldSubtitle}>Otworzy się okno podpisu dla klienta</Text>
                    </View>
                )}
            </Pressable>

            <SignatureDialog
                visible={dialogOpen}
                required={required}
                onCancel={() => setDialogOpen(false)}
                onConfirm={confirm}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {gap: spacing.xs},
    header: {flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 48},
    label: {color: colors.textMuted, fontSize: 13, fontWeight: "600"},
    field: {
        height: PREVIEW_HEIGHT,
        borderRadius: radius.md,
        borderWidth: 1,
        borderStyle: "dashed",
        borderColor: colors.border,
        backgroundColor: colors.surfaceRaised,
        overflow: "hidden",
        justifyContent: "center",
    },
    fieldSigned: {borderStyle: "solid", borderColor: colors.successSurface, padding: spacing.sm, paddingBottom: 30},
    fieldPressed: {opacity: 0.85, borderColor: colors.primary},
    fieldEmpty: {alignItems: "center", gap: 4},
    fieldIcon: {
        width: 40,
        height: 40,
        borderRadius: radius.sm,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "rgba(245, 158, 11, 0.12)",
        marginBottom: 4,
    },
    fieldTitle: {color: colors.text, fontSize: 15, fontWeight: "700"},
    fieldSubtitle: {color: colors.textMuted, fontSize: 12},
    signedBadge: {
        position: "absolute",
        left: spacing.sm,
        bottom: spacing.sm,
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        paddingHorizontal: spacing.sm,
        paddingVertical: 3,
        borderRadius: radius.pill,
        backgroundColor: colors.successSurface,
    },
    signedBadgeText: {color: colors.successText, fontSize: 11, fontWeight: "700"},
    backdrop: {
        flex: 1,
        justifyContent: "center",
        padding: spacing.lg,
        backgroundColor: "rgba(2, 6, 15, 0.72)",
    },
    dialog: {
        width: "100%",
        maxWidth: 560,
        alignSelf: "center",
        gap: spacing.lg,
        padding: spacing.lg,
        borderRadius: radius.xl,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        shadowColor: "#000",
        shadowOpacity: 0.45,
        shadowRadius: 24,
        shadowOffset: {width: 0, height: 12},
        elevation: 12,
    },
    dialogHeader: {flexDirection: "row", alignItems: "center", gap: spacing.md},
    dialogTitleIcon: {
        width: 38,
        height: 38,
        borderRadius: radius.sm,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "rgba(245, 158, 11, 0.12)",
    },
    dialogTitles: {flex: 1, gap: 2},
    dialogTitle: {color: colors.text, fontSize: 18, fontWeight: "800"},
    dialogSubtitle: {color: colors.textMuted, fontSize: 13},
    canvas: {
        height: CANVAS_HEIGHT,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surfaceRaised,
        overflow: "hidden",
        // In the browser a finger on the canvas must draw instead of scrolling or selecting text.
        ...Platform.select({web: {touchAction: "none", userSelect: "none", cursor: "crosshair"} as object, default: {}}),
    },
    baseline: {
        position: "absolute",
        left: spacing.xl,
        right: spacing.xl,
        bottom: 54,
        flexDirection: "row",
        alignItems: "flex-end",
        gap: spacing.sm,
    },
    baselineLine: {flex: 1, height: 1, backgroundColor: colors.border, marginBottom: 3},
    canvasHint: {
        ...typography.overline,
        position: "absolute",
        alignSelf: "center",
        bottom: 26,
        color: colors.textFaint,
    },
    clearButton: {position: "absolute", top: spacing.sm, right: spacing.sm},
    dialogActions: {flexDirection: "row", gap: spacing.sm},
    dialogAction: {flex: 1},
});
