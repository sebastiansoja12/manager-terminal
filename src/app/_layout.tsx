import {Stack} from "expo-router";
import {StatusBar} from "expo-status-bar";
import React from "react";
import {SafeAreaProvider} from "react-native-safe-area-context";
import {TerminalProvider} from "../state/TerminalContext";
import {TrackingProvider} from "../state/TrackingContext";
import {KeyboardSafeScreen} from "../ui/KeyboardSafeScreen";
import {colors} from "../ui/theme";

export default function RootLayout() {
    return (
        <SafeAreaProvider>
            <TerminalProvider>
                <TrackingProvider>
                    <StatusBar style="dark"/>
                    <Stack
                        screenLayout={({children}) => <KeyboardSafeScreen>{children}</KeyboardSafeScreen>}
                        screenOptions={{
                            headerStyle: {backgroundColor: colors.surface},
                            headerShadowVisible: false,
                            headerTintColor: colors.text,
                            headerTitleStyle: {fontWeight: "700", fontSize: 18},
                            headerBackButtonDisplayMode: "minimal",
                            contentStyle: {backgroundColor: colors.background},
                        }}
                    >
                        <Stack.Screen name="index" options={{headerShown: false}}/>
                        <Stack.Screen name="activate" options={{headerShown: false}}/>
                        <Stack.Screen name="login" options={{headerShown: false}}/>
                        <Stack.Screen name="(tabs)" options={{headerShown: false}}/>
                        <Stack.Screen name="shipment-lookup" options={{title: "Sprawdź przesyłkę"}}/>
                        <Stack.Screen name="batch-lookup" options={{title: "Kontrola statusów paczek"}}/>
                        <Stack.Screen name="shipment-incidents" options={{title: "Problemy z przesyłką"}}/>
                        <Stack.Screen name="incident" options={{title: "Przypisane zgłoszenie"}}/>
                        <Stack.Screen name="pallet-check" options={{title: "Kontrola palety"}}/>
                        <Stack.Screen name="pallet-lookup" options={{title: "Sprawdź paletę"}}/>
                        <Stack.Screen name="device" options={{title: "Urządzenie"}}/>
                        <Stack.Screen name="diagnostics" options={{title: "Diagnostyka terminala"}}/>
                        <Stack.Screen name="scanner" options={{title: "Terminal"}}/>
                        <Stack.Screen name="history" options={{title: "Historia"}}/>
                        <Stack.Screen name="settings" options={{title: "Moje ustawienia"}}/>
                        <Stack.Screen name="chat" options={{title: "Czat"}}/>
                        <Stack.Screen name="chat-thread" options={{title: "Rozmowa"}}/>
                        <Stack.Screen name="pickup-points" options={{title: "Punkty odbioru"}}/>
                        <Stack.Screen name="pickup-point" options={{title: "Punkt odbioru"}}/>
                        <Stack.Screen name="vehicle" options={{title: "Moje auto"}}/>
                        <Stack.Screen name="deliveries" options={{title: "Moje dostawy"}}/>
                        <Stack.Screen name="day-summary" options={{title: "Podsumowanie dnia"}}/>
                        <Stack.Screen name="load-check" options={{title: "Kontrola załadunku"}}/>
                        <Stack.Screen name="delivery" options={{title: "Dostawa"}}/>
                        <Stack.Screen name="delivery-history" options={{title: "Historia i powiązania"}}/>
                        <Stack.Screen name="announcements" options={{title: "Komunikaty i stan systemu"}}/>
                        <Stack.Screen name="address-notes" options={{title: "Wskazówki do adresów"}}/>
                        <Stack.Screen name="address-note" options={{title: "Wskazówki do adresu"}}/>
                        <Stack.Screen name="delivery-drafts" options={{title: "Robocze notatki"}}/>
                        <Stack.Screen name="processes" options={{title: "Moje procesy"}}/>
                        <Stack.Screen name="process" options={{title: "Operacja"}}/>
                    </Stack>
                </TrackingProvider>
            </TerminalProvider>
        </SafeAreaProvider>
    );
}
