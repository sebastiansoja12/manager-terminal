import {CameraView, useCameraPermissions} from "expo-camera";
import {useFocusEffect} from "expo-router";
import React, {useCallback, useRef, useState} from "react";
import {Image, Linking, StyleSheet, Text, View} from "react-native";
import {validateIncidentPhoto} from "../terminal/incidents";
import type {IncidentPhoto} from "../terminal/incidents";
import {Banner, Button} from "./components";
import {colors, radius, spacing} from "./theme";

export function IncidentPhotoField({photo, onChange, onCameraChange, disabled}: {
    photo: IncidentPhoto | null; onChange: (photo: IncidentPhoto | null) => void;
    onCameraChange: (open: boolean) => void; disabled: boolean;
}) {
    const [permission, requestPermission] = useCameraPermissions();
    const [camera, setCamera] = useState(false);
    const [ready, setReady] = useState(false);
    const [capturing, setCapturing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const cameraRef = useRef<CameraView>(null);
    const capturingRef = useRef(false);
    const active = useRef(false);

    useFocusEffect(useCallback(() => {
        active.current = true;
        setCapturing(capturingRef.current);
        return () => {
            active.current = false;
            setCamera(false);
            onCameraChange(false);
            setReady(false);
        };
    }, [onCameraChange]));

    const closeCamera = () => {
        setCamera(false);
        setReady(false);
        onCameraChange(false);
    };

    const capture = async () => {
        if (!cameraRef.current || !ready || capturingRef.current || disabled) {
            return;
        }
        capturingRef.current = true;
        setCapturing(true);
        setError(null);
        try {
            const picture = await cameraRef.current.takePictureAsync({base64: true, quality: 0.35});
            if (!active.current) {
                return;
            }
            const captured = {uri: picture.uri, base64: picture.base64 || "", capturedAt: new Date().toISOString()};
            validateIncidentPhoto(captured);
            onChange(captured);
            closeCamera();
        } catch (exception) {
            if (active.current) {
                setError((exception as Error).message);
            }
        } finally {
            capturingRef.current = false;
            if (active.current) {
                setCapturing(false);
            }
        }
    };

    return (
        <View style={styles.root}>
            {photo ? <Image accessibilityLabel="Zdjęcie problemu z przesyłką" source={{uri: photo.uri}} style={styles.preview} resizeMode="contain"/> : null}
            {camera && permission?.granted ? (
                <>
                    <CameraView ref={cameraRef} facing="back" mode="picture" style={styles.preview}
                                onCameraReady={() => setReady(true)}
                                onMountError={({message}) => { setReady(false); setError(message); }}/>
                    <Button label="Zrób zdjęcie" icon="camera" onPress={() => { void capture(); }} disabled={!ready || disabled} loading={capturing}/>
                    <Button label="Anuluj zdjęcie" variant="ghost" disabled={capturing} onPress={closeCamera}/>
                </>
            ) : camera ? (
                <>
                    <Text style={styles.hint}>Zezwól na aparat, aby dołączyć zdjęcie problemu.</Text>
                    <Button label={permission?.canAskAgain === false ? "Otwórz ustawienia aparatu" : "Zezwól na aparat"}
                            onPress={() => { void (permission?.canAskAgain === false ? Linking.openSettings() : requestPermission()); }}/>
                    <Button label="Anuluj zdjęcie" variant="ghost" onPress={closeCamera}/>
                </>
            ) : (
                <Button label={photo ? "Zrób nowe zdjęcie" : "Dodaj zdjęcie (opcjonalnie)"} icon="camera" variant="secondary" disabled={disabled}
                        onPress={() => { setError(null); setReady(false); setCamera(true); onCameraChange(true); }}/>
            )}
            {photo && !camera ? <Button label="Usuń zdjęcie" icon="trash" variant="ghost" disabled={disabled} onPress={() => onChange(null)}/> : null}
            {error ? <Banner tone="danger" title="Nie udało się dodać zdjęcia" description={error}/> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    root: {gap: spacing.md},
    preview: {width: "100%", height: 300, borderRadius: radius.md, backgroundColor: "#000", overflow: "hidden"},
    hint: {color: colors.textMuted, fontSize: 13},
});
