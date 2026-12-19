import {useHeaderHeight} from "expo-router/react-navigation";
import React from "react";
import {KeyboardAvoidingView, Platform} from "react-native";

// Android no longer resizes the window for the keyboard, so every screen shrinks by its height here.
// On iOS the lists do it themselves through automaticallyAdjustKeyboardInsets.
export function KeyboardSafeScreen({children}: {children: React.ReactNode}) {
    const headerHeight = useHeaderHeight();
    return (
        <KeyboardAvoidingView style={{flex: 1}} behavior="padding" enabled={Platform.OS === "android"} keyboardVerticalOffset={headerHeight}>
            {children}
        </KeyboardAvoidingView>
    );
}
