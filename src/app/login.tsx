import {Redirect, router} from "expo-router";
import React, {useState} from "react";
import {ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {useTerminal} from "../state/TerminalContext";
import {Banner, Button, Disclosure, Field} from "../ui/components";
import {Icon} from "../ui/Icon";
import {colors, radius, spacing} from "../ui/theme";

const ASSIGNMENT_MODE_LABELS: Record<string, string> = {
    PERSONAL: "osobiste",
    SHARED: "wspólne dla oddziału",
};

const confirmDeregistration = (onConfirm: () => void) => {
    const message = "Urządzenie trzeba będzie aktywować ponownie kodem z panelu managera.";
    if (Platform.OS === "web") {
        if (window.confirm(`Wyrejestrować to urządzenie?\n\n${message}`)) {
            onConfirm();
        }
        return;
    }
    Alert.alert("Wyrejestrować to urządzenie?", message, [
        {text: "Anuluj", style: "cancel"},
        {text: "Wyrejestruj", style: "destructive", onPress: onConfirm},
    ]);
};

export default function LoginScreen() {
    const insets = useSafeAreaInsets();
    const {ready, pairKey, device, serverUrl, login, deregister} = useTerminal();
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    if (!ready) { return <View style={[styles.root, styles.loading]}><ActivityIndicator color={colors.primary}/></View>; }

    if (!pairKey) {
        return <Redirect href="/activate"/>;
    }

    const canSubmit = username.trim() && password;

    const submit = async () => {
        if (!canSubmit || loading) {
            return;
        }
        setLoading(true);
        setError(null);
        try {
            await login(username, password);
            setPassword("");
            router.replace("/home");
        } catch (exception) {
            setError((exception as Error).message);
        } finally {
            setLoading(false);
        }
    };

    const deviceDescription = [
        device?.deviceType,
        device?.departmentCode ? `oddział ${device.departmentCode}` : null,
        device?.assignmentMode ? ASSIGNMENT_MODE_LABELS[device.assignmentMode] : null,
    ].filter(Boolean).join(" · ");

    return (
        <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <ScrollView contentContainerStyle={[styles.content, {paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.xxl}]} keyboardShouldPersistTaps="handled">
                <View style={styles.hero}>
                    <View style={styles.brand}>
                    <View style={styles.logo}>
                        <Icon name="scan" size={22} color={colors.accentText}/>
                    </View>
                    <Text style={styles.eyebrow}>manager<Text style={styles.brandSuffix}> / terminal</Text></Text>
                    </View>
                    <Text style={styles.title}>Twoja zmiana
zaczyna się tutaj.</Text>
                    <Text style={styles.subtitle}>Zaloguj się na tym urządzeniu, aby rozpocząć pracę.</Text>
                </View>
                <View style={styles.form}>
                    <Field label="Login" icon="user" value={username} onChangeText={setUsername} placeholder="np. s-soja" textContentType="username"/>
                    <Field
                        label="Hasło"
                        icon="lock"
                        value={password}
                        onChangeText={setPassword}
                        secureTextEntry
                        textContentType="password"
                        returnKeyType="go"
                        onSubmitEditing={submit}
                    />
                    {error ? <Banner tone="danger" title="Nie udało się zalogować" description={error}/> : null}
                    <Button label="Rozpocznij pracę" onPress={submit} disabled={!canSubmit} loading={loading} large/>
                </View>
                <Disclosure title={device?.deviceId || "Urządzenie aktywne"} hint={deviceDescription || serverUrl}>
                <Pressable accessibilityRole="button" onPress={() => confirmDeregistration(async () => {
                    await deregister();
                    router.replace("/activate");
                })}>
                    <Text style={styles.link}>To nie to urządzenie? Wyrejestruj je</Text>
                </Pressable>
                </Disclosure>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    loading: {alignItems: "center", justifyContent: "center"},
    root: {flex: 1, backgroundColor: colors.background},
    content: {padding: spacing.xl, paddingBottom: spacing.xxl, gap: spacing.lg, flexGrow: 1, justifyContent: "center", width: "100%", maxWidth: 520, alignSelf: "center"},
    hero: {gap: spacing.xl, marginBottom: spacing.md},
    brand: {flexDirection: "row", alignItems: "center", gap: spacing.md, marginBottom: spacing.xl},
    brandSuffix: {color: colors.textMuted, fontWeight: "400"},
    logo: {
        width: 42, height: 42, borderRadius: radius.md, backgroundColor: colors.accent,
        alignItems: "center", justifyContent: "center",
    },
    eyebrow: {color: colors.text, fontSize: 18, fontWeight: "700", letterSpacing: -0.5},
    title: {color: colors.text, fontSize: 36, lineHeight: 41, letterSpacing: -1.2, fontWeight: "600"},
    subtitle: {color: colors.textMuted, fontSize: 15, lineHeight: 23},
    form: {gap: spacing.lg},
    formTitle: {color: colors.text, fontSize: 20, fontWeight: "700", marginBottom: spacing.xs},
    link: {color: colors.info, fontSize: 14, fontWeight: "600", textAlign: "center", paddingVertical: spacing.md},
});
