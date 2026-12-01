import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import {Platform} from "react-native";

export const readJson = async <T>(key: string, fallback: T, failOnError = false): Promise<T> => {
    try {
        const raw = await AsyncStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw) as T;
    } catch (error) {
        if (failOnError) { throw error; }
        return fallback;
    }
};

export const writeJson = async (key: string, value: unknown, failOnError = false): Promise<void> => {
    try {
        if (value === null || value === undefined) {
            await AsyncStorage.removeItem(key);
        } else {
            await AsyncStorage.setItem(key, JSON.stringify(value));
        }
    } catch (error) {
        if (failOnError) {
            throw error;
        }
    }
};

export const readJsonEntries = async (prefix: string): Promise<{key: string; value: unknown}[]> => {
    const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(prefix));
    const entries: {key: string; value: unknown}[] = [];
    for (let index = 0; index < keys.length; index += 100) {
        const values = await AsyncStorage.multiGet(keys.slice(index, index + 100));
        for (const [key, raw] of values) {
            if (raw === null) { continue; }
            try { entries.push({key, value: JSON.parse(raw)}); }
            catch { entries.push({key, value: undefined}); }
        }
    }
    return entries;
};

export const readSecret = async (key: string): Promise<string | null> => {
    try {
        if (Platform.OS === "web") {
            return await AsyncStorage.getItem(key);
        }
        return await SecureStore.getItemAsync(key);
    } catch {
        return null;
    }
};

export const writeSecret = async (key: string, value: string | null): Promise<void> => {
    try {
        if (Platform.OS === "web") {
            if (value) {
                await AsyncStorage.setItem(key, value);
            } else {
                await AsyncStorage.removeItem(key);
            }
            return;
        }
        if (value) {
            await SecureStore.setItemAsync(key, value);
        } else {
            await SecureStore.deleteItemAsync(key);
        }
    } catch {
    }
};
